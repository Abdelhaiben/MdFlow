# Development workflow

Start a new Codex chat for a distinct phase or bug. Open it at the MdFlow repository root so the project guide is easy to find. Continue the same chat for follow-ups that rely on its active work. Link the task brief, one or two relevant guides, and any specific evidence. Use small, scoped searches and test output. Record real decisions once in the relevant guide.

1. Write a short task brief with the outcome and acceptance checks.
2. Inspect the affected entry point and run a targeted check. Implement in small changes and exercise the feature normally.
3. At handoff, apply the [verification checkpoints](TESTING.md#verification-checkpoints). Record tests, skipped checks, and remaining risks. Link screenshots or CI where useful.
4. Update the authoritative guide when behavior, architecture, or verification changes. Index historical decisions and evidence in [History](history/README.md).

## Task brief

```text
Outcome
In scope and out of scope
Relevant files or evidence
Acceptance checks and data preservation
```

## Handover

```text
Current state and commit or diff
Decisions and key files
Checks run, results, and evidence
Remaining work, blockers, or owner decisions
```

## Model and tools

Start ordinary coding chats with GPT-6.2 Sol at Medium and Standard speed, where available. Use the model picker for a specific chat.

| Task | Starting choice |
| --- | --- |
| Small documentation edits and mechanical cleanup | Sol at Low, or Luna at Low if available |
| Focused fixes, features, tests, and routine releases | Sol at Medium |
| UI design and implementation | Sol at Medium with Taste. Terra at Medium is useful for screenshot review or desktop navigation where available. |
| Migration, data loss, security, or difficult cross-layer regressions | Sol at High or Astra at High for an ambiguous diagnosis. Increase effort only when the evidence warrants it. |

Keep GitHub available for repository work and browser or Windows verification tools for UI tasks. Use the existing test tools for local changes. Open only the skill and integration needed for the task. Account-wide defaults and integration changes require owner approval. See [OpenAI model selection](https://learn.chatgpt.com/docs/model-selection).

## Usage review

Compare at least five comparable tasks per category before and after changing the workflow. Record the task category, model and effort, elapsed time, available input/cached input/output counts, and the verification result. Use the same scope, runner, fixture set, and acceptance checks. Compare medians and count follow-up fixes or failed checks. Keep the sample locally and exclude transcript text. Account-level usage can include unrelated chats, so compare it over matched periods only as a secondary signal. See the official [Codex commands](https://learn.chatgpt.com/docs/developer-commands) and [usage guidance](https://learn.chatgpt.com/docs/pricing).
