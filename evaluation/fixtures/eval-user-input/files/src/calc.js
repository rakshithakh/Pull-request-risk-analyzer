export function calculate(req, res) {
  const result = eval(req.body.expression);
  res.json({ result });
}

export function makeHandler(code) {
  return new Function('ctx', code);
}
