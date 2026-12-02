export function citoUrl(path: string): URL {
  const [pathname, query] = path.split("?");
  if (
    path.split("?").length > 2 ||
    !/^\/(cs2|dota2|lol|valorant)\/[A-Za-z0-9_./%-]*$/.test(pathname) ||
    pathname.includes("..") ||
    (query != null && !/^[A-Za-z0-9_=&%.-]*$/.test(query))
  )
    throw new Error("DESTINATION_REJECTED");
  const url = new URL(`/api/v1${path}`, "https://api.citoapi.com");
  if (
    url.origin !== "https://api.citoapi.com" ||
    url.username ||
    url.password ||
    !url.pathname.startsWith("/api/v1/")
  )
    throw new Error("DESTINATION_REJECTED");
  return url;
}
