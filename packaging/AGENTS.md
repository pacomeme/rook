# Desktop packages

- `deliver()` replaces all of `build/dist/` with the current host’s files. Collect other platforms’ verified artifacts after the last local build or keep them outside that directory until release staging.
- Blood clears `CPATH` and `C_INCLUDE_PATH` for native packages and `LD_LIBRARY_PATH` for isolated tests. Pass Linux header and library paths through `linux.py`’s Clang wrapper. Stage only the static wgpu archive. Blood UI’s optional libraries can yield a headless binary, so keep the ELF dependency and renderer symbol checks.
- Blood strips Linux release builds by default. If `nm` reports “no symbols”, check that `build_executable(..., symbols=True)` passes `--symbols`. Verify `wgpuCreateInstance` before `strip`, then check dependencies on the stripped ELF.
