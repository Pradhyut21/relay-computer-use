# Relay benchmark findings

Relay compares concurrent and sequential execution on the same scripted dispatch-board commands for the Scogo AI computer-use internship challenge. With a stable interim transcript, concurrent planning overlaps roughly **180 ms** of the assumed planner delay with the time before command commit. It also avoids waiting for the assumed **200 ms** stream tail once it receives a complete action. Under these assumptions, about 380 ms of simulated waiting falls outside the commit-to-action interval, plus any wait saved by using a frame already in memory.

Each mode ran 60 scripted trials, including 24 transcript replays and 12 typed cases that moved the target. The timings below describe only these scripts.

| Scenario | Concurrent p50 / p95 | Sequential p50 / p95 | Applied, concurrent / sequential |
| --- | ---: | ---: | ---: |
| Local pixel locator, typed | 0.7 / 3.0 ms | 34.6 / 42.9 ms | 12/12 · 12/12 |
| Simulated planner, typed | 504.3 / 516.6 ms | 750.4 / 752.5 ms | 12/12 · 12/12 |
| Simulated planner, stable transcript | 317.4 / 332.0 ms | 729.8 / 749.3 ms | 12/12 · 12/12 |
| Simulated planner, corrected transcript | 508.7 / 531.4 ms | 733.0 / 751.5 ms | 12/12 · 12/12 |
| Simulated planner, moved control | 635.4 / 652.3 ms | No action applied | 12/12 · 0/12 |

## What changed the timing

- Concurrent mode starts inference from the latest observed frame and dispatches when it receives a complete action. Sequential mode waits for the next capture and for the planner stream to end.
- The correction script exercised cancellation of the provisional plan and verified execution of the final target. It used 24 planner requests in concurrent mode and 12 in sequential mode.
- In the scripted target-move cases, the concurrent observer cancelled the affected attempt and retried once using the new frame. The sequential comparison performs one attempt and rejects stale coordinates. These cases cover the scripted rearrangement of the dispatch board.
- The observer uses a one-frame buffer and only sends images to the planner on demand. Stable trials used one planner request per command in each mode. In the simulated stable-transcript trials, concurrent mode observed 192 frames, replaced 168 unconsumed frames, and made 12 planner requests.

## Method and limits

The benchmark ran 120 trials in headless Chromium on Windows. Each case ran 12 times per mode. Timing began when typed text or the replayed final transcript was committed and ended after the board validated and applied the click. Successful actions contribute to the nearest-rank p50 and p95. The observer targeted 30 Hz. The simulated planner produced its action after 500 ms and ended its stream 200 ms later. The replay injected interim speech text 180 ms before commit. In the moving-control case, the board rotated coordinates 100 ms after commit.

The local path uses the dispatch board's pixels and a color-based locator. The simulated path adds controlled delays to that same locator. Microphone transcription, network transport, live OpenAI inference, and native Windows click latency were outside the benchmark. Sub-second responsiveness remains unverified on a live voice-to-desktop path.

[View the raw trial data](benchmark-results.json).
