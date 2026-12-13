function handler(event) {
  var request = event.request;
  var uri = request.uri;

  if (uri === "/" || (uri.indexOf(".") === -1 && uri.indexOf("/api/") !== 0)) {
    request.uri = "/index.html";
  }

  return request;
}
