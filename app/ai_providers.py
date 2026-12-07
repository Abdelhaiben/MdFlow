"""Narrow, text-only AI provider transport. No redirects, proxies, or tools."""

from contextlib import contextmanager
from dataclasses import dataclass
import http.client
import ipaddress
import json
import re
import socket
import ssl
from urllib.parse import urlsplit

MAX_WIRE = 2 * 1024 * 1024
MAX_FRAME = 256 * 1024
MAX_TEXT = 96 * 1024


class AIError(Exception):
    def __init__(self, message, status=400, retry=0):
        super().__init__(message)
        self.status = status
        self.retry = retry


@dataclass(frozen=True)
class Provider:
    name: str
    base: str
    docs: str
    protocol: str = "chat"
    limit: str = "max_tokens"
    local: bool = False


PROVIDERS = {
    "openai": Provider("OpenAI", "https://api.openai.com/v1", "https://platform.openai.com/docs/guides/your-data", "responses"),
    "anthropic": Provider("Anthropic", "https://api.anthropic.com/v1", "https://platform.claude.com/docs/en/api/overview", "messages"),
    "gemini": Provider("Gemini", "https://generativelanguage.googleapis.com/v1beta", "https://ai.google.dev/gemini-api/terms", "gemini"),
    "openrouter": Provider("OpenRouter", "https://openrouter.ai/api/v1", "https://openrouter.ai/docs/guides/routing/provider-selection"),
    "groq": Provider("Groq", "https://api.groq.com/openai/v1", "https://console.groq.com/docs/openai", limit="max_completion_tokens"),
    "ollama": Provider("Ollama", "http://127.0.0.1:11434/v1", "https://docs.ollama.com/faq", local=True),
    "lmstudio": Provider("LM Studio", "http://127.0.0.1:1234/v1", "https://lmstudio.ai/docs/app/offline", local=True),
    "compatible": Provider("OpenAI-compatible", "", "https://platform.openai.com/docs/api-reference/chat"),
}


def endpoint(kind, value):
    provider = PROVIDERS[kind]
    if not provider.local and kind != "compatible":
        return provider.base
    value = value.strip() or provider.base
    try:
        url = urlsplit(value)
        port = url.port
    except ValueError:
        raise AIError("Enter a valid API address.") from None
    if (not url.hostname or len(value) > 256 or url.username is not None or
            not re.fullmatch(r"[\x21-\x7e]+", value) or any(char in value for char in "?#\\%")):
        raise AIError("Enter an API address without credentials, query parameters, or fragments.")
    if provider.local:
        if url.scheme != "http" or url.hostname != "127.0.0.1" or not port or url.path.rstrip("/") != "/v1":
            raise AIError("Use a literal 127.0.0.1 address with a runtime port and /v1.")
        return f"http://127.0.0.1:{port}/v1"
    if (url.scheme != "https" or not re.fullmatch(r"[a-z0-9.-]+", url.hostname) or
            "." not in url.hostname or url.hostname.endswith((".localhost", ".local", ".internal", ".")) or
            not re.fullmatch(r"(?:/[a-zA-Z0-9_-]+)*/?", url.path) or port == 0):
        raise AIError("Enter a public HTTPS API base with a plain path.")
    try:
        literal = ipaddress.ip_address(url.hostname)
    except ValueError:
        literal = None
    if literal and not public_ip(literal):
        raise AIError("This address is not a public destination.")
    return f"https://{url.hostname}{f':{port}' if port and port != 443 else ''}{url.path.rstrip('/')}"


def public_ip(address):
    return address.is_global and not (address.is_multicast or address.is_reserved or
        address.is_loopback or address.is_link_local or getattr(address, "ipv4_mapped", None) or
        getattr(address, "sixtofour", None) or getattr(address, "teredo", None) or
        (address.version == 6 and address in ipaddress.ip_network("64:ff9b::/96")))


class PinnedHTTPS(http.client.HTTPSConnection):
    def __init__(self, host, port, guard):
        super().__init__(host, port, timeout=15, context=ssl.create_default_context())
        self.guard = guard

    def connect(self):
        # Never resolve the hostname again after checking all DNS answers.
        answers = socket.getaddrinfo(self.host, self.port, type=socket.SOCK_STREAM)
        if not answers or any(not public_ip(ipaddress.ip_address(item[4][0])) for item in answers):
            raise AIError("The provider resolves to a restricted network address.")
        self.guard.check()
        for family, socktype, protocol, _, address in answers:
            raw = socket.socket(family, socktype, protocol)
            try:
                self.guard.attach(raw)
                raw.settimeout(8)
                raw.connect(address)
                self.sock = self._context.wrap_socket(raw, server_hostname=self.host, do_handshake_on_connect=False)
                self.guard.attach(self.sock)
                self.sock.do_handshake()
                self.sock.settimeout(15)
                return
            except OSError:
                raw.close()
                self.close()
                self.guard.check()
        raise AIError("Could not establish a verified TLS connection to the provider.", 502)


class LocalHTTP(http.client.HTTPConnection):
    def __init__(self, host, port, guard):
        super().__init__(host, port, timeout=15)
        self.guard = guard

    def connect(self):
        with_socket = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        self.sock = with_socket
        self.guard.attach(with_socket)
        with_socket.settimeout(15)
        with_socket.connect(("127.0.0.1", self.port))


@contextmanager
def provider_request(profile, key, guard, suffix, body=None):
    url = urlsplit(profile["base"])
    provider = PROVIDERS[profile["kind"]]
    connection = (LocalHTTP if provider.local else PinnedHTTPS)(url.hostname, url.port, guard)
    headers = {"Accept": "text/event-stream" if body else "application/json", "Accept-Encoding": "identity"}
    if key:
        if provider.protocol == "messages":
            headers["x-api-key"] = key
        elif provider.protocol == "gemini":
            headers["x-goog-api-key"] = key
        else:
            headers["Authorization"] = "Bearer " + key
    if provider.protocol == "messages":
        headers["anthropic-version"] = "2023-06-01"
    if body:
        headers["Content-Type"] = "application/json"
    try:
        guard.check()
        connection.request("POST" if body else "GET", url.path + suffix,
                           json.dumps(body, ensure_ascii=False).encode("utf-8") if body else None, headers)
        response = connection.getresponse()
        if response.status != 200:
            retry_header = response.getheader("Retry-After", "")
            from email.utils import parsedate_to_datetime
            from time import time
            try:
                retry = int(retry_header) if retry_header.isdigit() else int(parsedate_to_datetime(retry_header).timestamp() - time())
            except (ValueError, TypeError, OverflowError):
                retry = 0
            message = {
                401: "The provider rejected the API key.",
                403: "The provider denied access. Check the key and model permissions.",
                402: "The provider reported a billing or quota limit.",
                404: "The provider could not find this model or API route. Check the endpoint and model ID.",
                429: "The provider rate limited this request or reported a quota limit.",
            }.get(response.status, "The provider could not complete this request.")
            if 300 <= response.status < 400:
                message = "The provider redirected this request. Update the connection address explicitly."
            raise AIError(message, 429 if response.status == 429 else 502, max(0, min(retry, 86400)))
        yield response
    except (OSError, http.client.HTTPException, UnicodeError) as error:
        guard.check()
        if isinstance(error, TimeoutError):
            raise AIError("The provider timed out.", 504) from None
        raise AIError("The connection closed or could not be reached. Check the provider address or runtime.", 502) from None
    finally:
        connection.close()


def list_models(profile, key, guard):
    with provider_request(profile, key, guard, "/models") as response:
        payload = read_json(response.read(MAX_WIRE + 1))
        gemini = profile["kind"] == "gemini"
        rows = payload.get("models" if gemini else "data")
        if not isinstance(rows, list):
            raise AIError("Model discovery is unavailable. Enter a model ID manually.", 502)
        result = []
        for row in rows[:2000]:
            item = fields(row)
            model = item.get("name" if gemini else "id")
            methods = item.get("supportedGenerationMethods")
            if gemini and not (isinstance(methods, list) and "generateContent" in methods):
                continue
            if isinstance(model, str) and 0 < len(model) <= 240 and all(char.isprintable() for char in model):
                if not key or key not in model:
                    result.append(model.removeprefix("models/") if gemini else model)
        return list(dict.fromkeys(result))


def read_json(raw):
    if len(raw) <= MAX_WIRE:
        try:
            value = json.loads(raw)
            if isinstance(value, dict):
                return value
        except (ValueError, UnicodeError, RecursionError):
            pass
    raise AIError("The provider returned an invalid or oversized response.", 502)


def stream_events(response, guard):
    if response.getheader("Content-Type", "").split(";")[0].strip().lower() != "text/event-stream":
        raise AIError("The provider did not return a text stream.", 502)
    parts, total, frame = [], 0, 0
    while True:
        guard.check()
        line = response.readline(MAX_FRAME + 1)
        if not line:
            return
        frame += len(line)
        total += len(line)
        if frame > MAX_FRAME or total > MAX_WIRE:
            raise AIError("The provider response exceeded the stream limit.", 502)
        line = line.rstrip(b"\r\n")
        if not line:
            if parts:
                data = b"\n".join(parts)
                yield None if data == b"[DONE]" else read_json(data)
            parts, frame = [], 0
        elif line.startswith(b"data:"):
            parts.append(line[5:].removeprefix(b" "))


def generation_request(profile, messages, limit):
    adapter = PROVIDERS[profile["kind"]]
    body = {"model": profile["model"], "stream": True}
    if adapter.protocol == "responses":
        return "/responses", {**body, "store": False, "max_output_tokens": limit, "input": messages}
    if adapter.protocol == "messages":
        return "/messages", {**body, "max_tokens": limit, "system": messages[0]["content"], "messages": messages[1:]}
    if adapter.protocol == "gemini":
        model = profile["model"].removeprefix("models/")
        if not re.fullmatch(r"[A-Za-z0-9._-]+", model):
            raise AIError("Enter a Gemini model ID from the model catalog.")
        return "/models/" + model + ":streamGenerateContent?alt=sse", {
            "systemInstruction": {"parts": [{"text": messages[0]["content"]}]},
            "contents": [{"role": "model" if item["role"] == "assistant" else "user",
                          "parts": [{"text": item["content"]}]} for item in messages[1:]],
            "generationConfig": {"maxOutputTokens": limit},
        }
    body.update(messages=messages, **{adapter.limit: limit})
    if profile["kind"] in {"openrouter", "ollama"}:
        body["stream_options"] = {"include_usage": True}
    if profile["kind"] == "openrouter":
        provider = {"allow_fallbacks": False, "data_collection": "deny" if profile["denyCollection"] else "allow"}
        if profile["routing"]:
            provider["only"] = [profile["routing"]]
        if profile["model"].endswith(":free"):
            provider["max_price"] = {"prompt": 0, "completion": 0, "request": 0}
        body["provider"] = provider
    return "/chat/completions", body


def fields(value):
    return value if isinstance(value, dict) else {}


def count(value):
    return value if type(value) is int and value >= 0 else None


class StreamResult:
    def __init__(self, protocol):
        self.protocol = protocol
        self.complete = False
        self.terminal = False
        self.usage = {}
        self.bytes = 0

    def record(self, **totals):
        self.usage.update({key: value for key, raw in totals.items() if (value := count(raw)) is not None})

    def event(self, event):
        if event is None:
            if self.protocol == "chat" and self.complete:
                self.terminal = True
                return ""
            raise AIError("The provider ended its stream before confirming completion.", 502)
        kind = event.get("type")
        if event.get("error") or kind in ("error", "response.failed", "response.incomplete"):
            raise AIError("The provider could not finish the response. Review the partial output before retrying.", 502)
        if self.protocol == "responses":
            if kind == "response.completed":
                response = fields(event.get("response"))
                usage = fields(response.get("usage"))
                self.record(input=usage.get("input_tokens"), output=usage.get("output_tokens"),
                            cached=fields(usage.get("input_tokens_details")).get("cached_tokens"),
                            reasoning=fields(usage.get("output_tokens_details")).get("reasoning_tokens"))
                self.complete = self.terminal = response.get("status") == "completed"
            if kind == "response.output_text.delta":
                return event.get("delta", "")
        elif self.protocol == "messages":
            content = fields(event.get("delta"))
            if kind == "message_start":
                usage = fields(fields(event.get("message")).get("usage"))
                source = count(usage.get("input_tokens"))
                cache = count(usage.get("cache_read_input_tokens"))
                written = count(usage.get("cache_creation_input_tokens"))
                self.record(input=source + (cache or 0) + (written or 0) if source is not None else None,
                            cached=cache, cacheWritten=written, output=usage.get("output_tokens"))
            if kind == "message_delta":
                self.complete = content.get("stop_reason") in {"end_turn", "stop_sequence"}
                self.record(output=fields(event.get("usage")).get("output_tokens"))
            if kind == "message_stop":
                self.terminal = True
            if kind == "content_block_delta" and content.get("type") == "text_delta":
                return content.get("text", "")
            if kind == "content_block_start":
                content = fields(event.get("content_block"))
                if content.get("type") == "text":
                    return content.get("text", "")
        elif self.protocol == "gemini":
            usage = fields(event.get("usageMetadata"))
            output = count(usage.get("candidatesTokenCount"))
            reasoning = count(usage.get("thoughtsTokenCount"))
            self.record(input=usage.get("promptTokenCount"), output=output + (reasoning or 0) if output is not None else None,
                        cached=usage.get("cachedContentTokenCount"), reasoning=reasoning)
            candidates = event.get("candidates")
            if isinstance(candidates, list) and candidates:
                candidate = fields(candidates[0])
                finish = candidate.get("finishReason")
                if finish is not None:
                    self.complete = finish == "STOP"
                parts = fields(candidate.get("content")).get("parts", [])
                if not isinstance(parts, list):
                    raise AIError("The provider returned malformed text.", 502)
                return "".join(fields(part)["text"] for part in parts if fields(part).get("thought") is not True
                               and isinstance(fields(part).get("text"), str))
        else:
            usage = fields(event.get("usage")) or fields(fields(event.get("x_groq")).get("usage"))
            self.record(input=usage.get("prompt_tokens"), output=usage.get("completion_tokens"),
                        cached=fields(usage.get("prompt_tokens_details")).get("cached_tokens"),
                        reasoning=fields(usage.get("completion_tokens_details")).get("reasoning_tokens"))
            choices = event.get("choices", [])
            if isinstance(choices, list) and choices:
                choice = fields(choices[0])
                finish = choice.get("finish_reason")
                if finish is not None:
                    self.complete = finish == "stop"
                return fields(choice.get("delta")).get("content") or ""
        return ""


class VisibleText:
    """Withhold incomplete secret matches and published reasoning delimiters."""

    def __init__(self, key):
        self.key = key
        self.pending = ""
        self.thinking = False

    def feed(self, chunk, final=False):
        self.pending += chunk
        visible = []
        while self.pending:
            tag = "</think>" if self.thinking else "<think>"
            matches = [(index, pattern) for pattern in (tag, self.key) if pattern
                       and (index := self.pending.find(pattern)) != -1]
            if matches:
                index, pattern = min(matches)
                if not self.thinking:
                    visible.append(self.pending[:index])
                    if pattern != tag:
                        visible.append("[credential removed]")
                self.pending = self.pending[index + len(pattern):]
                if pattern == tag:
                    self.thinking = not self.thinking
                continue
            retained = max((length for pattern in (tag, self.key) if pattern for length in
                            range(1, min(len(pattern) - 1, len(self.pending)) + 1)
                            if self.pending.endswith(pattern[:length])), default=0)
            stop = len(self.pending) - retained
            if not self.thinking:
                visible.append(self.pending[:stop])
            self.pending = "" if final else self.pending[stop:]
            break
        return "".join(visible)


def generate(profile, key, guard, messages, limit):
    suffix, body = generation_request(profile, messages, limit)
    result = StreamResult(PROVIDERS[profile["kind"]].protocol)
    filter_text = VisibleText(key)
    visible = False
    with provider_request(profile, key, guard, suffix, body) as response:
        for event in stream_events(response, guard):
            chunk = result.event(event)
            if not isinstance(chunk, str):
                raise AIError("The provider returned malformed text.", 502)
            if chunk:
                result.bytes += len(chunk.encode("utf-8"))
                if result.bytes > MAX_TEXT:
                    raise AIError("The response exceeded MdFlow’s output safety limit.", 502)
                chunk = filter_text.feed(chunk)
                if chunk:
                    visible = True
                    yield {"type": "text", "text": chunk}
            if result.terminal:
                break
        guard.check()
        tail = filter_text.feed("", final=True)
        if tail:
            visible = True
            yield {"type": "text", "text": tail}
        terminal = result.terminal or result.protocol == "gemini"
        if not (terminal and result.complete and visible):
            raise AIError("The provider did not complete a usable text response.", 502)
        yield {"type": "done", "usage": result.usage}
