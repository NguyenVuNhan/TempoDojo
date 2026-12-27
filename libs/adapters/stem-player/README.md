The engine in `src/audio` is a copy of `stem/web/src/audio`; the list below names what differs. `vendor/` is Signalsmith Stretch 1.3.2, MIT, see `src/audio/vendor/LICENSE`.

- `keep.ts` and `keep.test.ts` are omitted.
- `engine.ts` passes the optional `EngineOptions.onSignedOut` callback to the loader instead of importing the session.
- `engine.test.ts` supplies a spy through that option instead of mocking the session.
- `speeds.spec.ts` checks playback at 25% and 125% through 200%.
