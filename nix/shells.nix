{ pkgs, node }:
let
  inherit (pkgs.stdenv.hostPlatform) isDarwin;
  inherit (import ./blood.nix { inherit pkgs; }) blood stdStore;
  oraclePython = pkgs.python3.withPackages (ps: [ ps.chess ]);
  sdk = pkgs.apple-sdk_15;
  llvm = if isDarwin then pkgs.llvmPackages else pkgs.llvmPackages_20;

  # Blood checks resolved headers against the compiler prefix. Nix splits
  # Clang's built-ins and AppKit's CUPS headers into separate store paths.
  # Keep a distinct compiler path for packaged builds: Blood caches native
  # objects by compiler and otherwise builds the Objective-C UI at -O3.
  macClang = release: pkgs.runCommand "rook-clang" { nativeBuildInputs = [ pkgs.makeWrapper ]; } ''
    makeWrapper ${pkgs.stdenv.cc}/bin/clang "$out/bin/clang" ${
      pkgs.lib.optionalString release ''
        --suffix NIX_CFLAGS_COMPILE " " "-Oz -flto=full" \
        --suffix NIX_CFLAGS_LINK " " "-Wl,-objc_stubs_small,-no_exported_symbols"
      ''
    }
    ln -s ${pkgs.stdenv.cc.cc.lib}/lib "$out/lib"
    ln -s ${sdk.cups-headers}/include "$out/include"
  '';
  webTools = {
    packages = [
      blood
      pkgs.gitMinimal
      pkgs.gnumake
      node
      pkgs.esbuild
      pkgs.binaryen
      pkgs.zip
      pkgs.unzip
      oraclePython
    ];
    BLOOD_CC = if isDarwin then "${macClang false}/bin/clang" else "${llvm.clang}/bin/clang";
    # The native wrapper adds flags that don't apply to freestanding Wasm.
    ROOK_WASM_CC =
      if isDarwin then "${pkgs.stdenv.cc.cc}/bin/clang" else "${llvm.clang-unwrapped}/bin/clang";
    BLOOD_WASM_LD = "${llvm.lld}/bin/wasm-ld";
    BLOOD_GIT = "${pkgs.gitMinimal}/bin/git";
    BLOOD_LIBLLVM = "${llvm.libllvm.lib}/lib/" + (if isDarwin then "libLLVM.dylib" else "libLLVM.so");
    BLOOD_STD_STORE = stdStore;
    BLOOD_TOOLCHAIN_AUTO = "0";
  };
  webShell =
    if isDarwin then
      pkgs.mkShell (webTools // {
        buildInputs = [ sdk ];
        ROOK_MAC_RELEASE_CC = "${macClang true}/bin/clang";
      })
    else
      pkgs.mkShellNoCC webTools;
in
{
  web = webShell;
  static = pkgs.mkShellNoCC {
    packages = [
      pkgs.actionlint
      pkgs.gitMinimal
      pkgs.gnumake
      oraclePython
    ];
  };
  release = pkgs.mkShellNoCC {
    packages = [
      node
      pkgs.zip
      pkgs.unzip
    ];
  };
}
// pkgs.lib.optionalAttrs isDarwin {
  default = webShell;
  assets = pkgs.mkShellNoCC {
    packages = [
      pkgs.uv
      pkgs.python311
      pkgs.python312
    ];
    UV_PYTHON_DOWNLOADS = "never";
  };
}
