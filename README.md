# Relay

Relay is a prototype for Scogo AI’s computer-use internship challenge. It includes an interactive dispatch board and an optional Windows foreground-window client. The benchmark uses scripted inputs and simulated planner delays to test overlap and cancellation.

## Run the demo

Open `docs/index.html` in a recent browser to run typed commands in either mode without installing anything. The hosted demo uses the same standalone file.

On macOS or Linux, start the local server from the repository root.

```sh
python3 serve.py --open
```

On Windows, double-click **Start Relay.cmd** or run `python serve.py --open`. The server needs Python 3.10 or later. Open [the local demo](http://127.0.0.1:8765) if your browser does not open automatically. Use the local server for the optional OpenAI backend and the browser microphone permission flow. The local planner needs no account or Python packages.

- Choose **Concurrent** or **Sequential**, then run **Dispatch Lake**. The event log records the command, planning, and verified action. Last action measures command commit to board update.
- Choose **Local + simulated 500 ms**, run another command, then click **Shuffle stations** while planning. Concurrent mode discards the old plan and retries once against the new layout. Sequential mode rejects a stale click.
- In Chrome, choose **Use mic**, allow microphone access, and say **Dispatch Iris**. For a correction, try **Dispatch Iris, actually dispatch Ember** as a single utterance. Speech recognition availability depends on the browser and its speech service. The browser may send audio to its own transcription service. Typed commands run locally when the local planner is selected.

The station examples are Lake, Ember, Iris, and Solar. The browser sends only an explicitly committed command to the board executor. The local planner reads colored station markers from canvas pixels and returns a position. The executor checks the scene revision and resolves the returned coordinates to the requested station.

## Optional OpenAI planner

Install `httpx`, set `OPENAI_API_KEY` in your terminal environment, and restart the demo. This enables the **OpenAI** planner. Each request sends a board image and its requested station to OpenAI. The default is `gpt-6.1-terra` with reasoning effort `none`. Use `RELAY_MODEL` and `RELAY_REASONING` to select a different compatible configuration. The server keeps the key on the Python side. [Model documentation](https://developers.openai.com/api/docs/models/gpt-6.1-terra)

```text
python -m pip install httpx
python serve.py --open
```

The shared HTTP client streams Responses API events. Concurrent mode consumes the first complete function-call arguments. Sequential mode waits for the end of the response stream. [Responses streaming events](https://developers.openai.com/api/reference/resources/responses/streaming-events)

## Optional Windows foreground-window client

With an API key and `httpx` plus `Pillow`, the typed-command client can locate and click a visible control in a chosen Windows app. Use a window you are comfortable sharing with OpenAI. Focus the named app during the four-second countdown. The first command previews and revalidates the point. Add `--click` to send a single Windows mouse click. The client rechecks foreground focus, the window position, changed pixels, and the window at the click point immediately before dispatch.

```text
python -m pip install httpx Pillow
python desktop.py --title Calculator --target "the digit 7 button"
python desktop.py --title Calculator --target "the digit 7 button" --click
```

Use `--mode sequential` to take a screenshot after the command starts and wait for the complete API response. Concurrent mode samples the foreground window into a single latest-frame slot and dispatches after complete tool arguments. The native client's timer starts after the countdown and setup. Voice is available in the dispatch board demo. The native command reports whether Windows accepted the click input. [Pillow screenshot reference](https://pillow.readthedocs.io/en/stable/reference/ImageGrab.html), [Windows SendInput reference](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-sendinput)

## Reproduce the benchmark

```text
python -m pip install playwright
python -m playwright install chromium
python benchmark.py --runs 12 --out benchmark-results.json
```

The benchmark drives the same browser engine, canvas observer, pixel locator, and executor as the demo. Both modes use the same planner per trial. Its simulation delays availability of the action by 500 ms and stream completion by an additional 200 ms. Transcript replay injects an interim command 180 ms before the final command. Time starts at final command commit. The benchmark also rotates station coordinates 100 ms after a commit and measures the result. See [FINDINGS.md](FINDINGS.md) for the captured results and their scope. Raw per-trial results are in [benchmark-results.json](benchmark-results.json).

## Hosting

Run `python3 build_demo.py docs/index.html` to regenerate the standalone demo. GitHub Pages can publish `docs/` from the default branch. The hosted demo uses the local pixel locator and the simulated timing option in the browser. The Python backends run locally.

## How the pipeline works

- Screen sampling checks the workspace about 30 times a second. The browser reuses its pixel snapshot while the board revision is stable. The agent retains one latest frame and replans only on a command or one invalidated snapshot.
- The speech listener forwards interim and final text. Concurrent mode can stage one valid interim command. A correction invalidates it immediately, and the executor requires final text before any action.
- The planner yields one complete action, with one active planner iterator per browser agent. The executor validates its target and revision. A changed revision cancels the old attempt and allows one retry.
- Sequential mode waits for final text, then the next sampled frame, then the entire planner stream. It validates the command once before dispatch.
