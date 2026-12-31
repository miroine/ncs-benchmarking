#!/bin/sh
cd "$(dirname "$0")"
[ -f dist/ncs-benchmarking.jar ] || ./build.sh
exec java -jar dist/ncs-benchmarking.jar "$@"
