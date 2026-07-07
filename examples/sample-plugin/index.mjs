/**
 * Sample cmdki plugin — demonstrates extension through the typed
 * @cmdki/plugin-sdk interfaces only (Constitution art. 10). It registers
 * one health check and one workflow step without touching core.
 *
 * Enable it by adding the absolute path of this file to `plugins` in
 * ~/.cmdki/config.json:
 *   "plugins": ["/path/to/cmdki/examples/sample-plugin/index.mjs"]
 *
 * @type {import('@cmdki/plugin-sdk').CmdkiPlugin}
 */
export default {
  name: 'sample-plugin',
  version: '0.1.0',
  register(ctx) {
    ctx.registerHealthCheck({
      name: 'large-file-check',
      description: 'Flags tracked files larger than 1 MB (advisory)',
      run(hctx) {
        return hctx.files
          .filter((f) => f.size > 1024 * 1024)
          .map((f) => ({
            severity: 'info',
            message: `${f.path} is ${(f.size / 1048576).toFixed(1)} MB`,
            path: f.path,
            detail: 'Contributed by sample-plugin via the typed HealthCheck interface.',
          }));
      },
    });

    ctx.registerWorkflowStep({
      name: 'sample-echo',
      description: 'Logs a greeting — proves plugins can add workflow steps',
      run(wctx) {
        wctx.log(`sample-plugin step ran for project ${wctx.projectId}`);
      },
    });
  },
};
