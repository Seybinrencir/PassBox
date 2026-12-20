/** Returns false if the server does not answer or reports itself as unhealthy. */
export async function isServerHealthy(signal: AbortSignal): Promise<boolean> {
  try {
    const response = await fetch("/api/v1/health/", { signal });
    return response.ok;
  } catch {
    return false;
  }
}
