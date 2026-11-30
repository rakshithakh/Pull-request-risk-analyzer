import React from 'react';

export function Comment({ html }) {
  return <div dangerouslySetInnerHTML={{ __html: html }} />;
}

export function renderBanner(el, message) {
  el.innerHTML = message;
}
