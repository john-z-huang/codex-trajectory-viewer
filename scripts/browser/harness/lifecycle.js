import { rm } from "node:fs/promises";
import { sourceHashes } from "./fixtures.js";
import { pathExists } from "./workspace.js";
import { errorMessage } from "../cleanup.js";

async function closeNodeServer(server) {
  if (!server?.listening) return;
  await new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
}

export class HarnessLifecycle {
  constructor(tempRoot) {
    this.tempRoot = tempRoot;
  }

  async rememberSources(fixtures) {
    this.fixtures = fixtures;
    this.initialHashes = await sourceHashes(fixtures.sourceFiles);
  }

  cleanup() {
    if (!this.cleanupPromise) this.cleanupPromise = this.closeAndRemove();
    return this.cleanupPromise;
  }

  async closeAndRemove() {
    const errors = [];
    await this.closeWeb(errors);
    await this.closeApi(errors);
    await this.closeLogger(errors);
    const fixturesUnchanged = await this.verifySources(errors);
    await this.removeTemporaryFiles(errors);
    return {
      tempRootRemoved: !(await pathExists(this.tempRoot)),
      fixturesUnchanged,
      errors,
    };
  }

  async closeWeb(errors) {
    try {
      if (this.viteServer) await this.viteServer.close();
      if (this.logWebServer) await closeNodeServer(this.logWebServer);
    } catch (error) {
      errors.push("Vite close: " + String(error?.message ?? error));
    }
  }

  async closeApi(errors) {
    try {
      await closeNodeServer(this.apiServer);
    } catch (error) {
      errors.push("API close: " + String(error?.message ?? error));
    }
  }

  async closeLogger(errors) {
    try {
      if (this.logger) await this.logger.close();
    } catch (error) {
      errors.push("memory logger close: " + String(error?.message ?? error));
    }
  }

  async verifySources(errors) {
    if (!this.initialHashes) return null;
    try {
      const current = await sourceHashes(this.fixtures.sourceFiles);
      const unchanged =
        JSON.stringify(current) === JSON.stringify(this.initialHashes);
      if (!unchanged)
        errors.push("synthetic source files changed during browser validation");
      return unchanged;
    } catch (error) {
      errors.push("fixture hash check: " + String(error?.message ?? error));
      return null;
    }
  }

  async removeTemporaryFiles(errors) {
    try {
      await rm(this.tempRoot, { recursive: true, force: true });
    } catch (error) {
      errors.push(
        "temporary fixture cleanup: " + String(error?.message ?? error),
      );
    }
  }

  async failStartup(error) {
    let outcome;
    try {
      outcome = { result: await this.cleanup() };
    } catch (cleanupError) {
      outcome = { error: cleanupError };
    }
    if ("error" in outcome) {
      throw new Error(
        errorMessage(error) +
          "; cleanup failed: " +
          errorMessage(outcome.error),
        { cause: error },
      );
    }
    const { result } = outcome;
    const failures = [
      ...(result.errors ?? []),
      ...(result.tempRootRemoved
        ? []
        : ["temporary fixtures directory was not removed"]),
    ];
    // 成功清理的取消保留 AbortError 身份；有清理错误时继续按失败处理。
    if (error?.name === "AbortError" && failures.length === 0) throw error;
    const cleanupMessage = failures.length
      ? "; cleanup failed: " + failures.join("; ")
      : "";
    throw new Error(errorMessage(error) + cleanupMessage, {
      cause: error,
    });
  }
}
