#!/bin/sh
# Builds dist/ncs-benchmarking.jar with the JDK alone (Java 21 or newer). "./build.sh test" also runs the self-test.
set -e
cd "$(dirname "$0")"
rm -rf dist/classes && mkdir -p dist/classes dist/test
javac --release 21 -encoding UTF-8 -d dist/classes src/main/java/no/ncs/benchmarking/*.java
cp -R src/main/resources/. dist/classes/
jar --create --file dist/ncs-benchmarking.jar --main-class no.ncs.benchmarking.App -C dist/classes .
if [ "$1" = "test" ]; then
  javac --release 21 -encoding UTF-8 -cp dist/classes -d dist/test src/test/java/no/ncs/benchmarking/*.java
  java -cp dist/classes:dist/test no.ncs.benchmarking.SelfTest
fi
rm -rf dist/classes dist/test
echo "Built dist/ncs-benchmarking.jar"
