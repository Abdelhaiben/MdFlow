using System.Buffers.Binary;
using System.IO.Pipes;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.Win32;
using Microsoft.Win32.SafeHandles;

namespace MarkdownToWord.Desktop;

internal sealed class IntegrationBroker(string profile, Action<object> post, Func<bool> available) : IDisposable
{
    internal const int Limit = 262144;
    internal const string HostName = "com.mdflow.clipper";
    internal static readonly string DefaultProfile = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Markdown to Word", "WebView2");
    internal static readonly string Profile = Path.GetFullPath(
        Environment.GetEnvironmentVariable("MDFLOW_DESKTOP_PROFILE") ?? DefaultProfile);
    internal static string ProfileId(string path) =>
        Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(Path.GetFullPath(path).TrimEnd('\\').ToLowerInvariant())))[..24];
    internal static string CredentialFolder(string path) => Path.Combine(path, "MdFlowIntegrations");
    private static string PipeName(string id) => "MdFlow.Integrations.v1." + id;
    private readonly string profileId = ProfileId(profile);
    private readonly Dictionary<string, Grant> grants = new();
    private readonly Dictionary<string, TaskCompletionSource<JsonElement>> pending = new();
    private CancellationTokenSource? lifetime;

    private sealed record Grant(string Id, string Key, string Slot, string? Origin, DateTimeOffset Expires)
    {
        internal Queue<long> Requests { get; } = new();
    }

    internal void Handle(string type, JsonElement message, Action<Action> invoke)
    {
        switch (type)
        {
            case "integration-hello":
                post(new { type = "integration-host", profile = profileId, enabled = lifetime != null });
                break;
            case "integration-enable":
                if (lifetime == null && available()) Start(invoke);
                post(new { type = "integration-host", profile = profileId, enabled = lifetime != null });
                break;
            case "integration-disable":
                Dispose();
                post(new { type = "integration-host", profile = profileId, enabled = false });
                break;
            case "integration-pair":
                Pair(message);
                break;
            case "integration-revoke":
                if (Field(message, "id") is { } id && grants.Remove(id, out var grant)) Delete(grant);
                break;
            case "integration-result":
                if (Field(message, "relay") is { } relay && pending.TryGetValue(relay, out var result) &&
                    message.TryGetProperty("response", out var response) && response.ValueKind == JsonValueKind.Object)
                    result.TrySetResult(response.Clone());
                break;
        }
    }

    private void Start(Action<Action> invoke)
    {
        try
        {
            var first = Listen(PipeName(profileId), true);
            lifetime = new CancellationTokenSource();
            var token = lifetime.Token;
            for (int i = 0; i < 4; i++)
            {
                var listener = i == 0 ? first : null;
                _ = Task.Run(() => ServeAsync(listener, invoke, token));
            }
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException or System.ComponentModel.Win32Exception)
        {
            post(new { type = "integration-problem", message = "The local integration pipe could not start." });
        }
    }

    private void Pair(JsonElement message)
    {
        var nonce = Field(message, "nonce");
        var origin = Field(message, "origin");
        foreach (var expired in grants.Values.Where(item => item.Expires <= DateTimeOffset.UtcNow).ToArray())
        {
            grants.Remove(expired.Id);
            Delete(expired);
        }
        if (lifetime == null || !available() || grants.Count >= 16 ||
            !Guid.TryParseExact(nonce, "D", out _) || (origin != null && !IsExtensionOrigin(origin)))
        {
            post(new { type = "integration-paired", nonce, error = "The connection could not be created." });
            return;
        }
        var id = Guid.NewGuid().ToString();
        var slot = origin == null ? id : origin[19..^1];
        if (grants.Values.Any(item => item.Slot == slot))
        {
            post(new { type = "integration-paired", nonce, error = "Revoke the existing connection for this extension ID first." });
            return;
        }
        var grant = new Grant(id, Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(32)), slot, origin,
            DateTimeOffset.UtcNow.AddHours(8));
        try
        {
            Directory.CreateDirectory(CredentialFolder(profile));
            var bytes = JsonSerializer.SerializeToUtf8Bytes(new
            {
                id, key = grant.Key, profile = profileId, origin, expires = grant.Expires.ToUnixTimeMilliseconds(),
            });
            File.WriteAllBytes(CredentialPath(profile, slot), ProtectedData.Protect(bytes, null, DataProtectionScope.CurrentUser));
            grants.Add(id, grant);
            post(new { type = "integration-paired", nonce, id, expires = grant.Expires.ToUnixTimeMilliseconds() });
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException or CryptographicException)
        {
            Delete(grant);
            post(new { type = "integration-paired", nonce, error = "Windows could not protect the connection credential." });
        }
    }

    private static string CredentialPath(string profile, string slot) =>
        Path.Combine(CredentialFolder(profile), slot + ".dpapi");

    private void Delete(Grant grant)
    {
        try { File.Delete(CredentialPath(profile, grant.Slot)); }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException) { }
    }

    public void Dispose()
    {
        var source = lifetime;
        lifetime = null;
        source?.Cancel();
        source?.Dispose();
        foreach (var grant in grants.Values) Delete(grant);
        grants.Clear();
        foreach (var result in pending.Values) result.TrySetResult(Error("unavailable"));
        pending.Clear();
    }

    private async Task ServeAsync(NamedPipeServerStream? first, Action<Action> invoke, CancellationToken stop)
    {
        var listener = first;
        try
        {
            while (!stop.IsCancellationRequested)
            {
                using var pipe = listener ?? Listen(PipeName(profileId), false);
                listener = null;
                await pipe.WaitForConnectionAsync(stop).ConfigureAwait(false);
                using var deadline = CancellationTokenSource.CreateLinkedTokenSource(stop);
                deadline.CancelAfter(TimeSpan.FromSeconds(5));
                try
                {
                    using var request = await ReadAsync(pipe, deadline.Token).ConfigureAwait(false);
                    if (!IsCurrentUser(pipe))
                    {
                        await TryError(pipe, "unauthorized", deadline.Token).ConfigureAwait(false);
                        continue;
                    }
                    var response = new TaskCompletionSource<JsonElement>(TaskCreationOptions.RunContinuationsAsynchronously);
                    string relay = Guid.NewGuid().ToString();
                    var payloadRequest = request.RootElement.Clone();
                    var deadlineToken = deadline.Token;
                    invoke(() => Dispatch(payloadRequest, relay, response, deadlineToken));
                    bool delivered = false;
                    try
                    {
                        var payload = await response.Task.WaitAsync(deadline.Token).ConfigureAwait(false);
                        await WriteAsync(pipe, payload, deadline.Token).ConfigureAwait(false);
                        delivered = true;
                    }
                    finally
                    {
                        invoke(() =>
                        {
                            if (pending.Remove(relay) && !delivered)
                                post(new { type = "integration-abandon", relay });
                        });
                    }
                }
                catch (JsonException) { await TryError(pipe, "invalid_request", deadline.Token).ConfigureAwait(false); }
                catch (InvalidDataException) { await TryError(pipe, "invalid_request", deadline.Token).ConfigureAwait(false); }
                catch (Exception error) when (error is IOException or OperationCanceledException or InvalidOperationException) { }
            }
        }
        catch (Exception error) when (error is IOException or OperationCanceledException or
            InvalidOperationException or System.ComponentModel.Win32Exception) { }
        finally { listener?.Dispose(); }
    }

    private static bool IsCurrentUser(NamedPipeServerStream pipe)
    {
        using var owner = WindowsIdentity.GetCurrent();
        bool matches = false;
        try
        {
            pipe.RunAsClient(() =>
            {
                using var peer = WindowsIdentity.GetCurrent(ifImpersonating: true);
                matches = peer?.User is { } sid && owner.User is { } ownerSid && sid.Equals(ownerSid);
            });
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException or System.ComponentModel.Win32Exception) { }
        return matches;
    }

    private void Dispatch(JsonElement request, string relay, TaskCompletionSource<JsonElement> response, CancellationToken deadline)
    {
        if (deadline.IsCancellationRequested) return;
        if (lifetime == null || !available()) { response.TrySetResult(Error("unavailable")); return; }
        if (request.ValueKind != JsonValueKind.Object || !request.TryGetProperty("v", out var version) ||
            version.ValueKind != JsonValueKind.Number || !version.TryGetInt32(out int protocol) || protocol != 1)
        {
            response.TrySetResult(Error("incompatible_version"));
            return;
        }
        var id = Field(request, "client");
        var key = Field(request, "key");
        if (Field(request, "profile") != profileId || id == null || !grants.TryGetValue(id, out var grant) ||
            key is not { Length: 64 } || grant.Expires <= DateTimeOffset.UtcNow ||
            !CryptographicOperations.FixedTimeEquals(Encoding.UTF8.GetBytes(key), Encoding.UTF8.GetBytes(grant.Key)) ||
            grant.Origin != Field(request, "origin"))
        {
            response.TrySetResult(Error("unauthorized"));
            return;
        }
        long now = Environment.TickCount64;
        while (grant.Requests.TryPeek(out long oldest) && now - oldest >= 10_000) grant.Requests.Dequeue();
        if (grant.Requests.Count >= 24) { response.TrySetResult(Error("rate_limited")); return; }
        grant.Requests.Enqueue(now);
        if (Field(request, "op") is not { Length: > 0 and <= 32 } op ||
            Field(request, "requestId") is not { } requestId || !Guid.TryParseExact(requestId, "D", out _) ||
            !request.TryGetProperty("args", out var args) || args.ValueKind != JsonValueKind.Object)
        {
            response.TrySetResult(Error("invalid_request"));
            return;
        }
        pending.Add(relay, response);
        post(new { type = "integration-command", relay, client = grant.Id, requestId, op, args });
    }

    internal static string? Field(JsonElement value, string name) =>
        value.ValueKind == JsonValueKind.Object && value.TryGetProperty(name, out var field) &&
        field.ValueKind == JsonValueKind.String ? field.GetString() : null;
    internal static JsonElement Error(string code) => JsonSerializer.SerializeToElement(new { v = 1, status = code });
    internal static bool IsExtensionOrigin(string origin) =>
        Regex.IsMatch(origin, @"\Achrome-extension://[a-p]{32}/\z", RegexOptions.CultureInvariant);

    private static async Task TryError(Stream stream, string code, CancellationToken token)
    {
        try { await WriteAsync(stream, Error(code), token).ConfigureAwait(false); }
        catch (Exception error) when (error is IOException or OperationCanceledException) { }
    }

    private static async Task<JsonDocument> ReadAsync(Stream source, CancellationToken token)
    {
        byte[] header = new byte[4];
        await source.ReadExactlyAsync(header, token).ConfigureAwait(false);
        int size = BinaryPrimitives.ReadInt32LittleEndian(header);
        if (size is < 1 or > Limit) throw new InvalidDataException("Invalid frame length.");
        byte[] body = new byte[size];
        await source.ReadExactlyAsync(body, token).ConfigureAwait(false);
        return JsonDocument.Parse(body, new JsonDocumentOptions { MaxDepth = 24 });
    }

    private static async Task WriteAsync(Stream destination, JsonElement response, CancellationToken token)
    {
        byte[] bytes = JsonSerializer.SerializeToUtf8Bytes(response);
        if (bytes.Length > Limit) bytes = JsonSerializer.SerializeToUtf8Bytes(Error("result_too_large"));
        byte[] frame = new byte[bytes.Length + 4];
        BinaryPrimitives.WriteInt32LittleEndian(frame, bytes.Length);
        bytes.CopyTo(frame, 4);
        await destination.WriteAsync(frame, token).ConfigureAwait(false);
        await destination.FlushAsync(token).ConfigureAwait(false);
    }

    internal static async Task RunClipperAsync(string origin)
    {
        using var input = Console.OpenStandardInput();
        using var output = Console.OpenStandardOutput();
        using var deadline = new CancellationTokenSource(TimeSpan.FromSeconds(8));
        var token = deadline.Token;
        JsonElement response;
        try
        {
            if (!IsExtensionOrigin(origin)) throw new UnauthorizedAccessException();
            // Windows native messaging is explicitly registered by the user. Verify the
            // caller against the manifest as well as the existing browser-only credential.
            var registration = ReadRegistration(origin);
            using var message = await ReadAsync(input, token).ConfigureAwait(false);
            var root = message.RootElement;
            var op = Field(root, "op");
            if (root.ValueKind != JsonValueKind.Object)
                response = Error("invalid_request");
            else if (!root.TryGetProperty("v", out var wireVersion) || wireVersion.ValueKind != JsonValueKind.Number ||
                !wireVersion.TryGetInt32(out int version) || version != 1)
                response = Error("incompatible_version");
            else if (op is not ("status" or "capture" or "operation_status" or "cancel_operation") ||
                !root.TryGetProperty("args", out var args) || args.ValueKind != JsonValueKind.Object)
                response = Error("invalid_request");
            else
            {
                var slot = origin[19..^1];
                string profile = ProfileId(registration);
                using var pipe = new NamedPipeClientStream(".", PipeName(profile), PipeDirection.InOut,
                    PipeOptions.Asynchronous | PipeOptions.CurrentUserOnly, TokenImpersonationLevel.Identification);
                await pipe.ConnectAsync(900, token).ConfigureAwait(false);
                string file = CredentialPath(registration, slot);
                if (!File.Exists(file) || new FileInfo(file).Length > 65536) throw new UnauthorizedAccessException();
                using var credential = JsonDocument.Parse(ProtectedData.Unprotect(File.ReadAllBytes(file), null, DataProtectionScope.CurrentUser));
                if (Field(credential.RootElement, "profile") != profile || Field(credential.RootElement, "origin") != origin)
                    throw new UnauthorizedAccessException();
                var request = JsonSerializer.SerializeToElement(new
                {
                    v = 1, profile, client = Field(credential.RootElement, "id"), key = Field(credential.RootElement, "key"),
                    origin, op, requestId = Field(root, "requestId"), args,
                });
                await WriteAsync(pipe, request, token).ConfigureAwait(false);
                using var reply = await ReadAsync(pipe, token).ConfigureAwait(false);
                response = reply.RootElement.Clone();
            }
        }
        catch (Exception error) when (error is UnauthorizedAccessException or CryptographicException)
        { response = Error("unauthorized"); }
        catch (Exception error) when (error is JsonException or InvalidDataException)
        { response = Error("invalid_request"); }
        catch (Exception error) when (error is IOException or TimeoutException or OperationCanceledException)
        { response = Error("unavailable"); }
        await TryWriteReply(output, response).ConfigureAwait(false);
    }

    private static async Task TryWriteReply(Stream output, JsonElement response)
    {
        using var deadline = new CancellationTokenSource(TimeSpan.FromSeconds(2));
        try { await WriteAsync(output, response, deadline.Token).ConfigureAwait(false); }
        catch (Exception error) when (error is IOException or OperationCanceledException) { }
    }

    private static string ReadRegistration(string origin)
    {
        string? profile = null;
        foreach (string browser in new[] { @"Google\Chrome", @"Microsoft\Edge" })
        {
            using var registry = RegistryKey.OpenBaseKey(RegistryHive.CurrentUser, RegistryView.Registry64);
            using var key = registry.OpenSubKey($@"Software\{browser}\NativeMessagingHosts\{HostName}");
            if (key?.GetValue(null) is not string file || !File.Exists(file) || new FileInfo(file).Length > 65536) continue;
            using var document = JsonDocument.Parse(File.ReadAllBytes(file));
            var root = document.RootElement;
            if (root.ValueKind != JsonValueKind.Object || Field(root, "name") != HostName || Field(root, "type") != "stdio" ||
                !string.Equals(Field(root, "path"), Environment.ProcessPath, StringComparison.OrdinalIgnoreCase) ||
                !root.TryGetProperty("allowed_origins", out var allowed) || allowed.ValueKind != JsonValueKind.Array ||
                !allowed.EnumerateArray().Any(value => value.ValueKind == JsonValueKind.String && value.GetString() == origin)) continue;
            var parent = Directory.GetParent(Path.GetDirectoryName(file)!)?.FullName;
            if (parent == null || !string.Equals(Path.GetDirectoryName(file), CredentialFolder(parent), StringComparison.OrdinalIgnoreCase))
                throw new UnauthorizedAccessException();
            if (profile != null && !string.Equals(profile, parent, StringComparison.OrdinalIgnoreCase))
                throw new UnauthorizedAccessException();
            profile = parent;
        }
        return profile ?? throw new UnauthorizedAccessException();
    }

    private static NamedPipeServerStream Listen(string name, bool first)
    {
        using var identity = WindowsIdentity.GetCurrent();
        var sid = identity.User?.Value ?? throw new UnauthorizedAccessException();
        if (!ConvertStringSecurityDescriptorToSecurityDescriptor($"O:{sid}D:P(A;;GA;;;{sid})", 1,
            out nint descriptor, out _)) throw new System.ComponentModel.Win32Exception();
        try
        {
            var attributes = new SecurityAttributes { Size = Marshal.SizeOf<SecurityAttributes>(), Descriptor = descriptor };
            // Duplex | overlapped, byte framing, PIPE_REJECT_REMOTE_CLIENTS.
            var handle = CreateNamedPipe(@"\\.\pipe\" + name, 0x40000003u | (first ? 0x00080000u : 0u),
                0x00000008, 8, Limit, Limit, 0, ref attributes);
            if (handle.IsInvalid)
            {
                handle.Dispose();
                throw new System.ComponentModel.Win32Exception();
            }
            return new NamedPipeServerStream(PipeDirection.InOut, true, false, handle);
        }
        finally { LocalFree(descriptor); }
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct SecurityAttributes { public int Size; public nint Descriptor; public int Inherit; }
    [DllImport("advapi32.dll", EntryPoint = "ConvertStringSecurityDescriptorToSecurityDescriptorW",
        CharSet = CharSet.Unicode, SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool ConvertStringSecurityDescriptorToSecurityDescriptor(string sddl, uint revision, out nint descriptor, out uint size);
    [DllImport("kernel32.dll", EntryPoint = "CreateNamedPipeW", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern SafePipeHandle CreateNamedPipe(string name, uint access, uint mode, uint instances,
        int outgoing, int incoming, uint timeout, ref SecurityAttributes attributes);
    [DllImport("kernel32.dll")]
    private static extern nint LocalFree(nint memory);
}
