'use strict';

/*
 * Browser code for the invoice UI.
 * The browser NEVER calculates money. It sends the form to the server
 * (POST /api/invoices/preview while typing, POST /api/invoices on submit)
 * and only displays what the server returns.
 *
 * Security: all text is inserted with textContent (never innerHTML),
 * so customer-supplied text cannot run as HTML or script (XSS).
 */

const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
const money = (n) => inr.format(n);
const $ = (selector) => document.querySelector(selector);

const el = (tag, props = {}, ...children) => {
  const node = document.createElement(tag);
  Object.entries(props).forEach(([key, value]) => {
    if (key === 'class') node.className = value;
    else node.setAttribute(key, value);
  });
  children.forEach((child) => node.append(child));
  return node;
};

const state = { config: null, idempotencyKey: null, saved: null, timer: null, seq: 0 };

async function api(path, { method = 'GET', body, headers = {} } = {}) {
  const response = await fetch(path, {
    method,
    headers: body ? { 'Content-Type': 'application/json', ...headers } : headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await response.json().catch(() => null);
  if (!response.ok) {
    const error = new Error(json?.error?.message || 'Request failed.');
    error.details = json?.error?.details || [];
    throw error;
  }
  return json;
}

/* ---------- Form ---------- */

function addItemRow(values = { description: '', quantity: 1, unitPrice: '' }) {
  const row = el('div', { class: 'item-row' });
  const description = el('input', { 'aria-label': 'Item description', placeholder: 'Item', maxlength: 100 });
  const quantity = el('input', { 'aria-label': 'Quantity', type: 'number', min: 1, max: state.config.limits.maxQuantity, step: 1, inputmode: 'numeric' });
  const price = el('input', { 'aria-label': 'Unit price in rupees', type: 'number', min: 0.01, step: 0.01, inputmode: 'decimal', placeholder: '0.00' });
  description.value = values.description;
  quantity.value = values.quantity;
  price.value = values.unitPrice;
  const remove = el('button', { type: 'button', class: 'secondary remove', 'aria-label': 'Remove item' }, '×');
  remove.addEventListener('click', () => {
    if ($('#items').children.length > 2) { row.remove(); onChange(); } // 1 header + at least 1 row
  });
  row.append(description, quantity, price, remove);
  $('#items').append(row);
}

function readForm() {
  const rows = [...document.querySelectorAll('#items .item-row')];
  const payload = {
    customerName: $('#customerName').value.trim(),
    customerState: $('#customerState').value,
    items: rows.map((row) => {
      const [description, quantity, price] = row.querySelectorAll('input');
      return { description: description.value.trim(), quantity: Number(quantity.value), unitPrice: Number(price.value) };
    }),
    discountPercent: Number($('#discount').value || 0),
  };
  const gstin = $('#customerGstin').value.trim();
  if (gstin) payload.customerGstin = gstin;
  return payload;
}

function showErrors(error) {
  const box = $('#form-errors');
  box.replaceChildren(el('strong', {}, error.message));
  if (error.details?.length) {
    const list = el('ul');
    error.details.forEach((d) => list.append(el('li', {}, `${d.field}: ${d.message}`)));
    box.append(list);
  }
  box.hidden = false;
}

/* ---------- Invoice view ---------- */

function renderInvoice(invoice) {
  const s = invoice.summary;
  const paper = $('#invoice');
  const isDraft = invoice.status === 'DRAFT';

  const head = el('div', { class: 'inv-head' },
    el('div', {},
      el('h3', {}, invoice.seller.name),
      el('p', { class: 'inv-small' }, invoice.seller.address),
      el('p', { class: 'inv-small' }, `GSTIN ${invoice.seller.gstin}`)),
    el('div', { class: 'inv-meta' },
      el('p', { class: 'inv-small' }, 'Tax invoice'),
      isDraft ? el('span', { class: 'draft-tag' }, 'Draft preview') : el('strong', {}, invoice.invoiceNumber),
      isDraft ? el('p') : el('p', { class: 'inv-small' }, new Date(invoice.issuedAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }))));

  const parties = el('div', { class: 'inv-parties' },
    el('div', {}, el('h4', {}, 'Billed to'), el('p', {}, invoice.customer.name),
      el('p', { class: 'inv-small' }, invoice.customer.state),
      el('p', { class: 'inv-small' }, invoice.customer.gstin ? `GSTIN ${invoice.customer.gstin}` : 'GSTIN not provided')),
    el('div', {}, el('h4', {}, 'Type of supply'),
      el('p', {}, invoice.supplyType === 'INTRA_STATE' ? 'Within the state (CGST + SGST)' : 'Between states (IGST)')));

  const table = el('table', {},
    el('thead', {}, el('tr', {},
      el('th', {}, 'Item'), el('th', { class: 'num' }, 'Qty'), el('th', { class: 'num' }, 'Rate'), el('th', { class: 'num' }, 'Amount'))),
    el('tbody', {}, ...invoice.items.map((item) => el('tr', {},
      el('td', {}, item.description),
      el('td', { class: 'num' }, String(item.quantity)),
      el('td', { class: 'num' }, money(item.unitPrice)),
      el('td', { class: 'num' }, money(item.lineTotal))))));

  const line = (label, value, cls = '') => el('div', { class: cls }, el('span', {}, label), el('span', {}, value));
  const totals = el('div', { class: 'totals' }, line('Subtotal', money(s.subtotal)));
  if (s.discount > 0) totals.append(line(`Discount (${s.discountPercent}%)`, `− ${money(s.discount)}`));
  totals.append(line('Taxable amount', money(s.taxableAmount)));
  if (invoice.supplyType === 'INTRA_STATE') {
    totals.append(line(`CGST (${s.gstRate / 2}%)`, money(s.cgst)), line(`SGST (${s.gstRate / 2}%)`, money(s.sgst)));
  } else {
    totals.append(line(`IGST (${s.gstRate}%)`, money(s.igst)));
  }
  totals.append(line('Grand total', money(s.grandTotal), 'grand'));

  paper.replaceChildren(head, parties, el('div', { class: 'table-wrap' }, table), totals,
    el('p', { class: 'words' }, el('strong', {}, 'Amount in words: '), s.amountInWords),
    el('p', { class: 'note' }, 'Computer-generated invoice for a simulated environment. Fictional business and synthetic data.'));
}

function renderEmpty(message) {
  $('#invoice').replaceChildren(el('p', { class: 'empty' }, message));
}

function setStatus(text, isError = false) {
  const status = $('#status');
  status.textContent = text;
  status.classList.toggle('error', isError);
}

/* ---------- Live preview (server-calculated) ---------- */

function onChange() {
  state.saved = null;
  state.idempotencyKey = null; // the form changed, so it is a new request
  $('#actions').hidden = true;
  $('#form-errors').hidden = true;
  clearTimeout(state.timer);
  state.timer = setTimeout(refreshPreview, 450);
}

async function refreshPreview() {
  const payload = readForm();
  const ready = payload.items.some((item) => item.description && item.quantity > 0 && item.unitPrice > 0);
  if (!ready) {
    setStatus('');
    renderEmpty('Add an item with a quantity and price to see the invoice.');
    return;
  }
  // Preview works before the customer name is typed.
  const previewPayload = { ...payload, customerName: payload.customerName || 'Customer name' };
  previewPayload.items = previewPayload.items.filter((item) => item.description);
  const seq = (state.seq += 1);
  setStatus('Calculating on the server…');
  try {
    const { data } = await api('/api/invoices/preview', { method: 'POST', body: previewPayload });
    if (seq !== state.seq) return; // a newer request is already running
    renderInvoice(data);
    setStatus('Live preview: totals calculated by the server.');
  } catch (error) {
    if (seq !== state.seq) return;
    setStatus(error.details?.length ? `Check the form: ${error.details[0].field} ${error.details[0].message}` : error.message, true);
  }
}

/* ---------- Save ---------- */

async function submitForm(event) {
  event.preventDefault();
  const button = $('#submit');
  const payload = readForm();
  payload.items = payload.items.filter((item) => item.description || item.unitPrice);
  state.idempotencyKey ||= crypto.randomUUID(); // reused if the same request is retried or double-clicked
  button.disabled = true;
  $('#form-errors').hidden = true;
  clearTimeout(state.timer);
  try {
    const { data } = await api('/api/invoices', { method: 'POST', body: payload, headers: { 'Idempotency-Key': state.idempotencyKey } });
    state.saved = data;
    renderInvoice(data);
    setStatus(`Invoice ${data.invoiceNumber} saved.`);
    $('#actions').hidden = false;
    loadRecent();
  } catch (error) {
    showErrors(error);
    setStatus('');
  } finally {
    button.disabled = false;
  }
}

function resetForm() {
  $('#customerName').value = '';
  $('#customerGstin').value = '';
  $('#customerState').value = state.config.sellerState;
  $('#discount').value = 0;
  $('#items').replaceChildren(headerRow());
  addItemRow();
  onChange();
  $('#customerName').focus();
}

/* ---------- Recent invoices ---------- */

async function loadRecent() {
  const list = $('#recent');
  try {
    const { data } = await api('/api/invoices?limit=8');
    if (!data.length) {
      list.replaceChildren(el('li', { class: 'inv-small' }, 'No invoices yet. Generate your first one above.'));
      return;
    }
    list.replaceChildren(...data.map((inv) => {
      const open = el('button', { type: 'button' },
        el('span', {}, `${inv.invoiceNumber}  ${inv.customerName}`),
        el('strong', {}, money(inv.grandTotal)));
      open.addEventListener('click', async () => {
        const { data: full } = await api(`/api/invoices/${inv.id}`);
        state.saved = full;
        renderInvoice(full);
        setStatus(`Showing saved invoice ${full.invoiceNumber}.`);
        $('#actions').hidden = false;
        window.scrollTo({ top: 0, behavior: 'smooth' });
      });
      return el('li', {}, open);
    }));
  } catch (error) {
    list.replaceChildren(el('li', { class: 'inv-small' }, error.message));
  }
}

/* ---------- Start ---------- */

function headerRow() {
  return el('div', { class: 'item-head' }, el('span', {}, 'Description'), el('span', {}, 'Qty'), el('span', {}, 'Price (₹)'), el('span'));
}

async function init() {
  const { data } = await api('/api/config');
  state.config = data;
  data.states.forEach((name) => $('#customerState').append(el('option', { value: name }, name)));
  $('#customerState').value = data.sellerState;
  $('#discount').max = data.limits.maxDiscountPercent;

  const defaultItems = [
    { description: 'Mechanical Keyboard', quantity: 2, unitPrice: 2500 },
    { description: 'Wireless Mouse', quantity: 3, unitPrice: 800 },
    { description: '27-inch IPS Monitor', quantity: 1, unitPrice: 18500 },
    { description: 'USB-C Docking Station', quantity: 1, unitPrice: 4200 },
  ];
  $('#items').append(headerRow());
  defaultItems.forEach((item) => addItemRow(item));

  $('#invoice-form').addEventListener('input', onChange);
  $('#invoice-form').addEventListener('submit', submitForm);
  $('#add-item').addEventListener('click', () => {
    if ($('#items').children.length - 1 < data.limits.maxItems) { addItemRow(); onChange(); }
  });
  $('#print').addEventListener('click', () => window.print());
  $('#new').addEventListener('click', resetForm);

  refreshPreview();
  loadRecent();
}

init().catch((error) => setStatus(`Could not start: ${error.message}`, true));
