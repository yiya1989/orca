FROM ubuntu:20.04
ARG TARGETARCH
# The minimal Docker Hub image lacks TLS roots. Bootstrap them from signed Ubuntu APT indexes.
RUN printf 'Acquire::Retries "2";\nAcquire::http::Timeout "30";\nAcquire::https::Timeout "30";\nAcquire::Languages "none";\n' > /etc/apt/apt.conf.d/99-orca-mirror \
    && if [ ! -s /etc/ssl/certs/ca-certificates.crt ]; then \
        apt-get -o APT::Update::Error-Mode=any update \
        && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends ca-certificates; \
    fi \
    && sed -i -E \
    -e 's#http://(archive|security|ports)\.ubuntu\.com/#https://\1.ubuntu.com/#g' \
    /etc/apt/sources.list \
    && apt-get -o APT::Update::Error-Mode=any update \
    && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
    build-essential libwayland-dev python3 libgtk-3-0 xvfb xclip \
    $(if [ "$TARGETARCH" = arm64 ]; then echo gcc-x86-64-linux-gnu libc6-dev-amd64-cross; else echo gcc-aarch64-linux-gnu libc6-dev-arm64-cross; fi) \
    && rm -rf /var/lib/apt/lists/*
