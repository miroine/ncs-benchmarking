FROM eclipse-temurin:21-jdk AS build
WORKDIR /app
COPY . .
RUN ./build.sh

FROM eclipse-temurin:21-jre
WORKDIR /app
COPY --from=build /app/dist/ncs-benchmarking.jar .
# Downloads the public data for the opening views and prepares the program's classes, so a server that has just woken up answers at once.
# The app also works without them, so a failed download does not stop the build.
RUN mkdir -p saved && (java -XX:ArchiveClassesAtExit=app.jsa -XX:+UseSerialGC -jar ncs-benchmarking.jar --save saved || echo "Continuing without saved data"); ls -la . saved
USER 1000
EXPOSE 8080
# Sized for a 512 MB server; the memory limit follows the plan automatically.
CMD ["java", "-XX:+UseSerialGC", "-XX:MaxRAMPercentage=65", "-Xss512k", "-XX:TieredStopAtLevel=1", "-XX:SharedArchiveFile=app.jsa", "-Xshare:auto", "-jar", "ncs-benchmarking.jar", "--host", "0.0.0.0", "--saved", "saved"]
