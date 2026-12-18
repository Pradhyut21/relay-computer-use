# Relay benchmark findings

Relay applied all 60 concurrent commands in under one second in the controlled dispatch-board benchmark. With a simulated planner and a stable interim transcript, median latency fell from **729.8 ms to 317.4 ms**, a 56.5% reduction. The concurrent loop also recovered from all 12 moved controls.

| Scenario | Concurrent p50 / p95 | Sequential p50 / p95 | Actions under 1 s, concurrent / sequential |
| --- | ---: | ---: | ---: |
| Local pixel locator, typed | 0.7 / 3.0 ms | 34.6 / 42.9 ms | 12/12 · 12/12 |
| Simulated planner, typed | 504.3 / 516.6 ms | 750.4 / 752.5 ms | 12/12 · 12/12 |
| Simulated planner, stable transcript | 317.4 / 332.0 ms | 729.8 / 749.3 ms | 12/12 · 12/12 |
| Simulated planner, corrected transcript | 508.7 / 531.4 ms | 733.0 / 751.5 ms | 12/12 · 12/12 |
| Simulated planner, moved control | 635.4 / 652.3 ms | No action applied | 12/12 · 0/12 |

## What changed the timing

- Concurrent mode starts inference from the latest observed frame and dispatches when it receives a complete action. Sequential mode waits for the next capture and for the planner stream to end. In the simulated typed case, the concurrent loop saved about 246 ms at the median.
- A stable interim transcript starts planning about 180 ms before the final command. A corrected transcript cancels the provisional plan. All 12 corrected trials executed only the final target. Corrections used 24 planner requests in concurrent mode and 12 in sequential mode.
- The concurrent observer detected moved controls during inference, cancelled the affected attempt, and retried once using the new frame. The sequential comparison performs one attempt and rejects stale coordinates. None of the moving-control trials clicked a stale location.
- The observer uses a one-frame buffer and only sends images to the planner on demand. Stable trials used one planner request per command in each mode. In the simulated stable-transcript trials, concurrent mode observed 192 frames, replaced 168 unconsumed frames, and made 12 planner requests.

## Method and limits

The benchmark ran 120 trials in headless Chromium on Windows. Each case ran 12 times per mode. Timing began when typed text or the replayed final transcript was committed and ended after the board validated and applied the click. Successful actions contribute to the nearest-rank p50 and p95. The observer targeted 30 Hz. The simulated planner produced its action after 500 ms and ended its stream 200 ms later. The replay injected interim speech text 180 ms before commit. In the moving-control case, the board rotated coordinates 100 ms after commit.

The local path uses the dispatch board's actual pixels and a color-based locator. The simulated path adds controlled delays to that same locator. The measurements exclude microphone transcription, network transport, live OpenAI inference, and Windows desktop input. The package includes optional OpenAI and Windows integrations. Those paths have no live latency measurement. The browser demo uses local canvas sampling and browser speech recognition without a WebRTC transport.

The raw benchmark JSON, application source, and reproducibility script are in the source archive.
