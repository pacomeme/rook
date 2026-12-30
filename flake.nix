{
  description = "Rook development environment";

  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixpkgs-unstable";

  outputs =
    { nixpkgs, ... }:
    let
      pkgs = nixpkgs.legacyPackages.aarch64-darwin;
      sdk = pkgs.apple-sdk_15;
      version = "0.0.26";
      archive = pkgs.fetchurl {
        url = "https://github.com/anomalyco/blood/releases/download/v${version}/blood-${version}-macos-arm64.tar.gz";
        hash = "sha256-0FepiXMal11o2jIqXO5Ua3Lf9aBVOumn3wvzzb4r8Cg=";
      };
      blood = pkgs.runCommand "blood-${version}" { } ''
        mkdir -p "$out/bin" "$out/libexec/blood"
        tar -xzf ${archive} -C "$out/libexec/blood"
        ln -s "$out/libexec/blood/blood" "$out/bin/blood"
      '';
      # Blood checks resolved headers against the compiler prefix. Nix splits
      # Clang's built-ins and AppKit's CUPS headers into separate store paths.
      clang = pkgs.runCommand "rook-clang" { nativeBuildInputs = [ pkgs.makeWrapper ]; } ''
        makeWrapper ${pkgs.stdenv.cc}/bin/clang "$out/bin/clang"
        ln -s ${pkgs.stdenv.cc.cc.lib}/lib "$out/lib"
        ln -s ${sdk.cups-headers}/include "$out/include"
      '';
    in
    {
      devShells.aarch64-darwin.default = pkgs.mkShell {
        buildInputs = [ sdk ];
        packages = [
          blood
          pkgs.gitMinimal
          pkgs.gnumake
          pkgs.nodejs
          pkgs.esbuild
          (pkgs.python3.withPackages (ps: [ ps.chess ]))
        ];

        BLOOD_CC = "${clang}/bin/clang";
        # The native wrapper adds Darwin-only hardening flags to Clang.
        ROOK_WASM_CC = "${pkgs.stdenv.cc.cc}/bin/clang";
        BLOOD_WASM_LD = "${pkgs.llvmPackages.lld}/bin/wasm-ld";
        BLOOD_GIT = "${pkgs.gitMinimal}/bin/git";
        BLOOD_LIBLLVM = "${pkgs.llvmPackages.libllvm.lib}/lib/libLLVM.dylib";
        BLOOD_TOOLCHAIN_AUTO = "0";
      };
    };
}
