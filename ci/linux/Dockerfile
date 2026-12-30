ARG BASE=scratch
FROM ${BASE}

ARG SNAPSHOT
COPY linux-apt.txt ca-bundle.crt /tmp/

RUN set -eu; \
    test "$(dpkg --print-architecture)" = amd64; \
    test -n "$SNAPSHOT"; \
    rm -f /etc/apt/sources.list /etc/apt/sources.list.d/*; \
    for suite in noble noble-updates noble-security; do \
        printf 'deb https://snapshot.ubuntu.com/ubuntu/%s/ %s main universe\n' "$SNAPSHOT" "$suite"; \
    done > /etc/apt/sources.list; \
    # The base has no CA bundle. Use the flake's CA roots for this install.
    printf 'Acquire::https::CAInfo "/tmp/ca-bundle.crt";\nAcquire::Retries "3";\nAcquire::Check-Valid-Until "false";\n' > /etc/apt/apt.conf.d/99rook-snapshot; \
    apt-get -o APT::Update::Error-Mode=any update; \
    DEBIAN_FRONTEND=noninteractive xargs -r apt-get install -y --no-install-recommends < /tmp/linux-apt.txt; \
    rm -rf /var/lib/apt/lists/* /tmp/linux-apt.txt /tmp/ca-bundle.crt /etc/apt/apt.conf.d/99rook-snapshot
