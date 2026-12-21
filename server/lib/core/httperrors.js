const BAD_JSON = 'The request body is not valid JSON.';
const TOO_LARGE = 'The request is too large.';
const BAD_ENCODING = 'The request uses an unsupported encoding.';
const BAD_REQUEST = 'The request could not be processed.';
const SERVER_ERROR = 'Something went wrong on the server.';

const CLIENT_ERRORS = {
  __proto__: null,
  'entity.parse.failed': BAD_JSON,
  'entity.too.large': TOO_LARGE,
  'encoding.unsupported': BAD_ENCODING,
  'charset.unsupported': BAD_ENCODING
};

function statusOf(err) {
  const status = Number(err?.status || err?.statusCode);
  return Number.isInteger(status) && status >= 400 && status <= 599 ? status : 500;
}

export function notFound(req, res) {
  res.status(404).json({ error: 'not found' });
}

export function errorHandler(err, req, res, _next) {
  const status = statusOf(err);
  if (status >= 500) console.error('[request]', req.method, req.path, err);
  if (res.headersSent) return res.end();
  const error = status >= 500 ? SERVER_ERROR : (CLIENT_ERRORS[err?.type] || BAD_REQUEST);
  res.status(status).json({ error });
}