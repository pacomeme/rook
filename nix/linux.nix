{ pkgs }:
let
  pins = builtins.fromJSON (builtins.readFile ../ci/linux/ubuntu.json);
  dockerfile = ../ci/linux/Dockerfile;
  packages = ../packaging/linux-apt.txt;
  # Only these inputs go to Docker. Changing Rook or Blood reuses the same builder.
  context = pkgs.runCommand "rook-ubuntu" { } ''
    mkdir "$out"
    cp ${dockerfile} "$out/Dockerfile"
    cp ${packages} "$out/linux-apt.txt"
    cp ${pkgs.cacert}/etc/ssl/certs/ca-bundle.crt "$out/"
  '';
  recipe = builtins.hashString "sha256" (
    builtins.toJSON [
      pins.base
      pins.snapshot
      (builtins.hashFile "sha256" dockerfile)
      (builtins.hashFile "sha256" packages)
      pkgs.cacert.version
    ]
  );
in
assert builtins.match "ubuntu:24\\.04@sha256:[0-9a-f]{64}" pins.base != null;
assert builtins.match "[0-9]{8}T[0-9]{6}Z" pins.snapshot != null;
assert
  pins.builder == null
  || builtins.match "ghcr\\.io/pacomeme/rook-builder@sha256:[0-9a-f]{64}" pins.builder != null;
pkgs.writeShellApplication {
  name = "rook-linux";
  runtimeInputs = [
    pkgs.coreutils
    pkgs.docker-client
    pkgs.gnumake
    (pkgs.python3.withPackages (ps: [ ps.chess ]))
  ];
  runtimeEnv = {
    ROOK_BASE = pins.base;
    ROOK_SNAPSHOT = pins.snapshot;
    ROOK_BUILDER = if pins.builder == null then "" else pins.builder;
    ROOK_RECIPE = recipe;
    ROOK_CONTEXT = context;
  };
  text = builtins.readFile ../ci/linux/run.sh;
}
