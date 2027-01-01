/* global Response, URL */
// 只做一件事：把进错门的请求送到 https://nomiaqm.com，路径和问号后面原样带着。
export default {
  fetch(request) {
    const url = new URL(request.url)
    url.protocol = 'https:'
    url.hostname = 'nomiaqm.com'
    url.port = ''
    return Response.redirect(url.toString(), 301)
  },
}
