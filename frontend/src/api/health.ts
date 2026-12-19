export async function isServerHealthy(signal: AbortSignal): Promise<boolean> {
  try {
    const response = await fetch("/api/v1/health/", { signal, cache: "no-store" });
    return response.ok;
  } catch {
    return false;
  }
}
