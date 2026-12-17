// What kind of device is this? Parsed from the User-Agent the server already
// receives, for the admin device mix. Deliberately coarse: platform, OS
// version, browser family, phone/tablet/desktop. No fingerprinting — nothing
// entropy-harvesting, no canvas, no font lists, no WebGL renderer. A UA string
// is sent with every request anyway; reading it costs the user nothing extra.
//
// Pinned by tests/admin-telemetry.mjs.

export type DeviceInfo = {
  platform: "android" | "ios" | "windows" | "macos" | "linux" | "unknown";
  os_version: string;
  browser: "chrome" | "safari" | "firefox" | "edge" | "opera" | "samsung" | "webview" | "unknown";
  device_kind: "mobile" | "tablet" | "desktop" | "unknown";
};

export function parseDevice(ua: string): DeviceInfo {
  const s = String(ua || "");
  if (!s) return { platform: "unknown", os_version: "", browser: "unknown", device_kind: "unknown" };

  let platform: DeviceInfo["platform"] = "unknown";
  let os_version = "";
  let device_kind: DeviceInfo["device_kind"] = "unknown";

  const android = /Android (\d+(?:\.\d+)*)/.exec(s);
  const ios = /(iPhone|iPad|iPod)[^)]*? OS (\d+(?:_\d+)*)/.exec(s);
  const win = /Windows NT ([\d.]+)/.exec(s);
  const mac = /Mac OS X (\d+(?:[._]\d+){0,2})/.exec(s);

  if (android) {
    platform = "android";
    os_version = android[1];
    // Android tablets omit "Mobile" from the Chrome UA; phones carry it.
    device_kind = /Mobile/.test(s) ? "mobile" : "tablet";
  } else if (ios) {
    platform = "ios";
    os_version = ios[2].replace(/_/g, ".");
    device_kind = /iPad/.test(s) ? "tablet" : "mobile";
  } else if (win) {
    platform = "windows";
    os_version = win[1];
    device_kind = /Touch|Tablet/.test(s) ? "tablet" : "desktop";
  } else if (mac || /Macintosh/.test(s)) {
    platform = "macos";
    os_version = (mac?.[1] || "").replace(/_/g, ".");
    device_kind = "desktop";
  } else if (/X11|Linux/.test(s)) {
    platform = "linux";
    device_kind = "desktop";
  }

  let browser: DeviceInfo["browser"] = "unknown";
  // An in-app WebView (the Android APK's shell) announces itself with "; wv)"
  // plus the stock "Version/4.0" prefix — before the Chrome branch, or every
  // APK user would count as Chrome.
  if (android && /; wv\)/.test(s) && /Version\/\d/.test(s)) browser = "webview";
  else if (/Edg\//.test(s)) browser = "edge";
  else if (/OPR\//.test(s)) browser = "opera";
  else if (/SamsungBrowser\//.test(s)) browser = "samsung";
  else if (/Firefox\//.test(s)) browser = "firefox";
  else if (/Chrome\//.test(s)) browser = "chrome";
  else if (/Version\/[\d.]+.*Safari\//.test(s) || /Safari\//.test(s)) browser = "safari";

  return { platform, os_version, browser, device_kind };
}
