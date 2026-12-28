import { loadDeployment } from "./config.js";
import { bootstrapAgent } from "./bootstrap.js";
import { RegistrationFailure } from "./registration.js";
const configurationPath = process.argv[2];
if (!configurationPath) { process.stderr.write("Usage: runner-agent <absolute deployment configuration path>\n"); process.exitCode = 2; }
else {
  const controller = new AbortController(); const stop = () => controller.abort(new Error("Agent shutdown requested"));
  const fault = () => { process.exitCode = 1; controller.abort(new Error("Agent process fault")); };
  process.once("SIGINT", stop); process.once("SIGTERM", stop);
  process.once("uncaughtException", fault); process.once("unhandledRejection", fault);
  try {
    await bootstrapAgent(await loadDeployment(configurationPath), controller.signal, {
      onRegistrationRetry: ({attempt,maximum,category,delayMs}) => {
        process.stderr.write(`Agent registration ${attempt}/${maximum}: ${category}. Retrying in ${delayMs} ms.\n`);
      },
    });
  }
  catch (error) {
    process.stderr.write(error instanceof RegistrationFailure
      ? error.message + ". Check node ID, enrolled identity, TLS and control availability.\n"
      : "Agent startup or supervision failed. Check deployment identity, configuration and control availability.\n");
    process.exitCode = 1;
  }
  finally { process.removeListener("SIGINT", stop); process.removeListener("SIGTERM", stop); process.removeListener("uncaughtException", fault); process.removeListener("unhandledRejection", fault); }
}
