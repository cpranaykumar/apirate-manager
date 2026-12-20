# When an AI agent retries

An AI coding agent starts reviewing a pull request. It needs one completion per changed file. The person who opened the pull request clicks once, but their agent can issue many requests. The gateway must decide which ones get scarce inference capacity.

The **Agent demo** keeps the current review while you switch tabs. Expand **Request log** to inspect individual responses. **Lab** contains custom traffic controls and **Benchmarks** shows performance measurements.

## One-minute demo

1. Choose Free and retry every second. Click **Run review**. Five files pass immediately. File six receives HTTP 429 with Retry-After set to two seconds. The agent tries again after one second and gets another 429.
2. Choose **Follow Retry-After** and run the same review. Compare the HTTP calls and the GPU admissions. The agent does the same work with less gateway traffic.
3. Switch to Pro. The policy now admits all eight calls immediately. The task and model stay the same. Only the API key changes.
4. Open **Lab** in the top navigation to compare the token bucket with fixed and sliding windows. How much burst capacity should a tier offer?

| Policy | HTTP attempts | Blocked before GPU | Mock completions | Quota wait |
| --- | ---: | ---: | ---: | ---: |
| Free, retry every second | 14 | 6 | 8 | 6 seconds |
| Free, honor Retry-After | 11 | 3 | 8 | 6 seconds |
| Pro or Enterprise, either strategy | 8 | 0 | 8 | 0 seconds |

The Free bucket holds five requests and restores one every two seconds. Pro holds 20 and restores two per second. Enterprise holds 100 and restores ten per second. These are illustrative policies for an OpenAI-style API, independent of any provider’s actual limits or prices.

## Implementation and limits

Each attempt makes a real POST to /api/v1/chat/completions with a demo X-API-Key, X-Algorithm set to token-bucket and an agentRunId. A 429 keeps the current file pending. A 200 advances the review. The browser waits the selected number of seconds between retries. The policy clock advances only by retry waits, excluding network and inference latency for repeatable comparisons. Stop cancels the review. Runs end after eight successes or 24 attempts.

The server derives replay quotas from the tier and ignores client quota overrides. Each replay starts fresh. The in-memory cache holds up to 256 runs with a two-minute idle expiry. The separate algorithm lab allows custom settings and shared demo keys. Use one server replica.

No real code, paid provider, GPU or model is involved. The demo measures admission and retry traffic. It does not estimate dollar savings. The same eight successful calls still require inference. A request bucket controls arrival rate, not GPU utilization or concurrent jobs.

## Before connecting paid inference

Authenticate the caller and scope quotas to a stable server-owned tenant identity. Remove client clocks, run IDs and quota overrides from production admission. Enforce token budgets, concurrent inference limits and a global capacity ceiling alongside request quotas. Share atomic state across replicas, protect resets and benchmarks, and bound retries with deadlines and jitter. Never put provider credentials in browser code.

See [deployment and verification](DEPLOY.md). The backend regression test covers all three tiers and compares both retry strategies.
