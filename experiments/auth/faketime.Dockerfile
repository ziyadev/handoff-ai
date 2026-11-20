# Harness image + libfaketime, for clock-skew refresh experiments only.
# docker build -t handoff-harness:faketime -f experiments/auth/faketime.Dockerfile experiments/auth
FROM alchemy-dev/claudehome:fd1f7c5c
RUN apt-get update \
    && apt-get install --yes --no-install-recommends faketime \
    && rm -rf /var/lib/apt/lists/*
