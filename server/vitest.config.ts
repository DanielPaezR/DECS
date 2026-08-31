import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    globals: false,
    environment: "node",
    setupFiles: ["./tests/setup.ts"],
    // Integracion contra Postgres real (docker-compose.yml, servicio
    // postgres_test) — mas lento que un mock, el default de 5s de vitest se
    // queda corto en CI/maquinas cargadas.
    testTimeout: 15000,
    hookTimeout: 15000,
    pool: "forks",
    poolOptions: {
      forks: {
        // Todas las suites comparten la misma DB de test y el mismo helper
        // resetDatabase() en beforeEach — correr archivos en paralelo
        // pisotearia los datos de otro archivo a mitad de test.
        singleFork: true,
      },
    },
  },
});
