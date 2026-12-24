export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { refreshProcessSettings } = await import("@/lib/settings/model-settings");
  await refreshProcessSettings();
}
