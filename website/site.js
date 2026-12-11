const PRICE_CENTS = 7999;
const MAX_QUANTITY = 5;
const STORAGE_KEY = 'nr-cart-v1';
const currency = new Intl.NumberFormat('de-DE', {style: 'currency', currency: 'EUR'});
const euros = cents => currency.format(cents / 100);
const $ = id => document.getElementById(id);
const images = {
  angle: ['v2-angle', 'NEVERREST V2 in schräger Ansicht'],
  top: ['v2-top', 'Vorderseite mit Everest und NEVERREST-Schriftzug'],
  rear: ['v2-rear', 'Rückseite mit Kompass, DBBB, Sensoröffnung und Schrauben'],
  usb: ['v2-usb', 'Seitenansicht mit USB-C'],
};

let selectedQuantity = 1;
let cartQuantity = loadCart();
let demoResult = 0;
let activePage;
let selectedView = 'angle';
let viewer;
let viewerPromise;

function loadCart() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
    const item = Array.isArray(saved) && saved.find(line => line?.variant === 'obsidian');
    return item && Number.isInteger(item.qty) ? Math.min(MAX_QUANTITY, Math.max(item.qty, 0)) : 0;
  } catch {
    return 0;
  }
}

function persistCart() {
  try {
    const lines = cartQuantity ? [{variant: 'obsidian', qty: cartQuantity}] : [];
    localStorage.setItem(STORAGE_KEY, JSON.stringify(lines));
  } catch {
    // The demo remains available during the current page view.
  }
}

function setCart(quantity) {
  cartQuantity = Math.min(MAX_QUANTITY, Math.max(0, quantity));
  persistCart();
  paintCart();
}

function mountLine(id) {
  const view = $('cart-line').content.cloneNode(true);
  const el = $(id);
  const less = view.querySelector('[data-qty="less"]');
  const more = view.querySelector('[data-qty="more"]');
  const output = view.querySelector('[data-cart-quantity]');
  less.addEventListener('click', () => setCart(cartQuantity - 1));
  more.addEventListener('click', () => setCart(cartQuantity + 1));
  view.querySelector('[data-remove]').addEventListener('click', () => {
    setCart(0);
    if ($('cart-dialog').open) $('cart-empty').querySelector('a').focus();
    else $('checkout-empty').querySelector('a').focus();
  });
  el.append(view);
  return {less, more, output};
}

const cartLines = [mountLine('drawer-line'), mountLine('checkout-line')];

function paintCart() {
  $('cart-count').textContent = cartQuantity;
  const open = document.querySelector('[data-open-cart]');
  open.setAttribute('aria-label', 'Demokorb öffnen · ' + cartQuantity + ' Artikel');
  $('drawer-total').textContent = euros(PRICE_CENTS * cartQuantity);
  $('checkout-total').textContent = euros(PRICE_CENTS * cartQuantity);
  $('cart-empty').hidden = Boolean(cartQuantity);
  $('cart-active').hidden = !cartQuantity;
  $('checkout-empty').hidden = Boolean(cartQuantity || demoResult);
  $('checkout-active').hidden = Boolean(!cartQuantity || demoResult);
  $('checkout-done').hidden = !demoResult;
  for (const {less, more, output} of cartLines) {
    output.textContent = cartQuantity;
    less.disabled = cartQuantity <= 1;
    more.disabled = cartQuantity >= MAX_QUANTITY;
  }
}

function paintProductQuantity() {
  $('product-quantity').textContent = selectedQuantity;
  $('product-less').disabled = selectedQuantity === 1;
  $('product-more').disabled = selectedQuantity === MAX_QUANTITY;
  $('add-to-cart').disabled = cartQuantity === MAX_QUANTITY;
  $('add-to-cart').firstChild.textContent = cartQuantity === MAX_QUANTITY ? 'Maximale Demomenge erreicht ' : 'In den Demokorb ';
}

function route() {
  const anchor = location.hash.slice(1);
  const page = anchor === 'kasse' ? 'checkout' : ['shop', 'daten', 'faq'].includes(anchor) ? 'shop' : 'home';
  const pageChanged = page !== activePage;
  if (pageChanged && page !== 'checkout') demoResult = 0;
  activePage = page;
  for (const panel of document.querySelectorAll('[data-page]')) panel.hidden = panel.dataset.page !== page;
  $('mobile-menu').open = false;
  document.title = page === 'checkout' ? 'Demo-Bestellübersicht · NEVERREST' : page === 'shop' ? 'Demo-Shop · NEVERREST DBBB' : 'NEVERREST · Fitness-Tracker ohne Display';
  paintCart();
  paintProductQuantity();
  if (page === 'shop' && anchor !== 'shop') $(anchor)?.scrollIntoView();
  else if (page === 'home' && anchor && anchor !== 'start') {
    const target = document.getElementById(anchor);
    if (target && !target.closest('[hidden]')) target.scrollIntoView();
  } else if (pageChanged || anchor === 'start') window.scrollTo({top: 0, behavior: 'instant'});
  if (page === 'shop' && selectedView === '3d') viewer?.resize();
}

function selectPhoto(key) {
  const [file, alt] = images[key];
  $('gallery-still').src = 'assets/' + file + '.png';
  $('gallery-still').alt = alt;
  $('gallery-still').hidden = false;
  $('gallery-canvas').hidden = true;
}

function setGalleryButtons(key) {
  for (const button of document.querySelectorAll('[data-view]')) {
    button.setAttribute('aria-pressed', String(button.dataset.view === key));
  }
}

function showStaticFallback(message) {
  selectedView = 'angle';
  selectPhoto('angle');
  setGalleryButtons('angle');
  $('gallery-status').textContent = message;
}

async function changeView(key) {
  selectedView = key;
  setGalleryButtons(key);
  if (key !== '3d') {
    selectPhoto(key);
    $('gallery-status').textContent = 'CAD-Ansicht · Passform V2';
    return;
  }
  $('gallery-status').textContent = '3D-Modell wird geladen …';
  if (!viewerPromise) {
    viewerPromise = import('./viewer.js').then(({createViewer}) => createViewer(
      $('gallery-canvas'),
      () => {
        viewer = null;
        viewerPromise = null;
        showStaticFallback('3D-Verbindung unterbrochen. Die CAD-Ansichten bleiben verfügbar.');
      },
    ));
  }
  try {
    viewer = await viewerPromise;
    if (selectedView !== '3d') return;
    $('gallery-canvas').hidden = false;
    $('gallery-still').hidden = true;
    $('gallery-status').textContent = 'Zum Drehen ziehen oder Pfeiltasten verwenden';
    viewer.resize();
    $('gallery-canvas').focus({preventScroll: true});
  } catch {
    viewerPromise = null;
    if (selectedView === '3d') showStaticFallback('3D konnte nicht geladen werden. Die CAD-Ansichten bleiben verfügbar.');
  }
}

for (const button of document.querySelectorAll('[data-view]')) button.addEventListener('click', () => changeView(button.dataset.view));

const dialog = $('cart-dialog');
for (const button of document.querySelectorAll('[data-open-cart]')) button.addEventListener('click', () => dialog.showModal());
$('close-cart').addEventListener('click', () => dialog.close());
dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });
for (const link of dialog.querySelectorAll('[data-close-cart]')) link.addEventListener('click', () => dialog.close());
dialog.addEventListener('close', paintProductQuantity);

$('product-less').addEventListener('click', () => { selectedQuantity--; paintProductQuantity(); });
$('product-more').addEventListener('click', () => { selectedQuantity++; paintProductQuantity(); });
$('add-to-cart').addEventListener('click', () => {
  setCart(cartQuantity + selectedQuantity);
  dialog.showModal();
  paintProductQuantity();
});
$('finish-demo').addEventListener('click', () => {
  demoResult = cartQuantity;
  $('confirmation-copy').textContent = demoResult + ' × NEVERREST DBBB · Vorläufiger Warenwert ' + euros(PRICE_CENTS * demoResult);
  setCart(0);
  $('confirmation-heading').focus();
});

document.querySelector('.skip').addEventListener('click', event => {
  event.preventDefault();
  $('main').setAttribute('tabindex', '-1');
  $('main').focus();
});
for (const link of document.querySelectorAll('#mobile-menu a')) link.addEventListener('click', () => { $('mobile-menu').open = false; });
window.addEventListener('hashchange', route);
route();
