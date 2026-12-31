FROM eclipse-temurin:21-jdk AS build
WORKDIR /app
COPY . .
RUN ./build.sh

FROM eclipse-temurin:21-jre
WORKDIR /app
COPY --from=build /app/dist/ncs-benchmarking.jar .
USER 1000
EXPOSE 8080
# Sized for a 512 MB server; the memory limit follows the plan automatically.
CMD ["java", "-XX:+UseSerialGC", "-XX:MaxRAMPercentage=65", "-Xss512k", "-jar", "ncs-benchmarking.jar", "--host", "0.0.0.0"]
