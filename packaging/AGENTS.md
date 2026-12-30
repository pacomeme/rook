# Desktop packages

- `deliver()` replaces all of `build/dist/` with the current host’s files. Collect other platforms’ verified artifacts after the last local build or keep them outside that directory until release staging.
- Blood clears `CPATH` and `C_INCLUDE_PATH` for native packages. Pass Linux header flags through `linux.py`’s Clang wrapper. Blood UI’s optional libraries can yield a headless binary, so keep the ELF dependency and bundled wgpu path checks.
