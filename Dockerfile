FROM eclipse-temurin:21-jdk AS build
WORKDIR /app
COPY . .
RUN ./build.sh

FROM eclipse-temurin:21-jre
WORKDIR /app
COPY --from=build /app/dist/ncs-benchmarking.jar .
# Downloads the public data for the opening views and prepares the program's classes, so a server that has just woken up answers at once.
# When the sources do not answer after four tries the build stops, and the version that is already running, with its saved data, stays up.
RUN for try in 1 2 3 4; do rm -rf saved app.jsa; mkdir saved; \
      java -XX:ArchiveClassesAtExit=app.jsa -XX:+UseSerialGC -jar ncs-benchmarking.jar --save saved && [ -s saved/answer-discoveries.gz ] && [ -s saved/answer-benchmark.gz ] && [ -s app.jsa ] && ok=1 && break; \
      echo "The public data did not load, try $try"; sleep 60; done; ls -la . saved; [ "$ok" = 1 ]
USER 1000
EXPOSE 8080
# Sized for a 512 MB server; the memory limit follows the plan automatically.
CMD ["java", "-XX:+UseSerialGC", "-XX:MaxRAMPercentage=65", "-Xss512k", "-XX:TieredStopAtLevel=1", "-XX:SharedArchiveFile=app.jsa", "-Xshare:auto", "-jar", "ncs-benchmarking.jar", "--host", "0.0.0.0", "--saved", "saved"]
