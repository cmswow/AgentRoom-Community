export interface DeviceClient {
  request: (path: string, opts: RequestInit) => Promise<Response>;
  call: <T = unknown>(
    operation: string,
    params?: Record<string, unknown>,
  ) => Promise<T>;
}
declare global {
  interface Window {
    agentRoomDevice?: DeviceClient;
  }
}
export function getDevice() {
  return typeof window === "undefined" ? undefined : window.agentRoomDevice;
}
export function apiFetch(path: string, opts: RequestInit) {
  const device = getDevice();
  return device ? device.request(path, opts) : fetch(path, opts);
}
export async function copyText(value: string) {
  const device = getDevice();
  if (device) {
    await device.call("copy", { value });
    return;
  }
  await navigator.clipboard.writeText(value);
}
