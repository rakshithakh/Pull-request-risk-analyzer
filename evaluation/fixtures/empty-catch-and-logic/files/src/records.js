export function save(record, store) {
  try {
    store.write(record);
  } catch (err) {}
}

export function classify(code) {
  let label = '';
  if (label = lookup(code)) {
    return label;
  }
  switch (code) {
    case 1: return 'a';
    case 1: return 'b';
    default: return 'c';
  }
}

function lookup(c) { return c > 0 ? 'x' : ''; }
