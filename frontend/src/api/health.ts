/** Sunucu yanıt vermiyorsa ya da kendini sağlıksız bildiriyorsa false döner. */
export async function isServerHealthy(signal: AbortSignal): Promise<boolean> {
  try {
    const response = await fetch("/api/v1/health/", { signal });
    return response.ok;
  } catch {
    return false;
  }
}
