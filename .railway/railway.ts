import { bucket, defineRailway, postgres, project, service } from "railway/iac";

export default defineRailway(() => {
  const database = postgres("Postgres", {
    region: "ams",
    volume: {
      alerts: { usage: { "100": {}, "80": {}, "95": {} } },
      allowOnlineResize: true,
      region: "ams",
      sizeMB: 500,
    },
  });
  database.deploy = { multiRegionConfig: { ams: { numReplicas: 1 } } };
  database.networking = { privateNetworkEndpoint: "postgres" };
  const etheylFiles = bucket("etheyl-files", { region: "ams" });
  const etheyl = service("etheyl", {
    build: {
      buildEnvironment: "V3",
      builder: "DOCKERFILE",
      dockerfilePath: "infra/railway/Dockerfile",
    },
    healthcheck: "/api/v1/health",
    healthcheckTimeout: 150,
    preDeploy: "/app/railway/migrate.sh",
    replicas: { ams: 1 },
  });

  return project("etheyl", {
    variables: { managed: false },
    resources: [etheyl, database, etheylFiles],
  });
});
