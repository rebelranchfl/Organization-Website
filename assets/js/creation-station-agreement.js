// AI-Agent: Claude Code (Claude Opus 5.6)
// Shows the current notice and agreement from the database, records the signature,
// then sends the adult on to PayPal for the plan they picked.
import { supabase } from './supabase-client.js';

const $ = (id) => document.getElementById(id);
const OFFERS = ['young_creator_family', 'creator_website', 'club', 'club_studio_bundle', 'club_all_access_bundle'];
const offerParam = new URLSearchParams(location.search).get('offer');
const offer = OFFERS.includes(offerParam) ? offerParam : null;
let doc = null;

function status(message, isError = false) {
  $('sign-status').textContent = message || '';
  $('sign-status').classList.toggle('error', isError);
}

function sections(target, items) {
  const parts = items.flatMap(([title, text]) => {
    const h = document.createElement('h3');
    const p = document.createElement('p');
    h.textContent = title;
    p.textContent = text;
    return [h, p];
  });
  target.replaceChildren(...parts);
}

async function goOn() {
  if (!offer) {
    location.assign('creation-station-account.html');
    return;
  }
  status('Opening secure PayPal checkout…');
  $('continue-button').disabled = true;
  try {
    await window.RebelRanchPayments.startCheckout(supabase, offer);
  } catch (error) {
    status(error.message, true);
    $('continue-button').disabled = false;
  }
}

async function emailCopy() {
  const { data, error } = await supabase.functions.invoke('creation-station-family', { body: { action: 'agreement_copy' } });
  return !error && data?.sent === true;
}

function showSigned(signature) {
  $('sign-form').hidden = true;
  $('signed').hidden = false;
  const date = new Date(signature.signed_at).toLocaleDateString();
  $('signed-copy').textContent = signature.covers_children
    ? `You signed this on ${date}.`
    : `You signed this on ${date} as an adult maker. To add a child, sign again as the parent or guardian.`;
  $('continue-button').textContent = offer ? 'Continue to PayPal' : 'Go to My Creation Station Account';
  if (!signature.covers_children) {
    $('sign-form').hidden = false;
    $('sign-form').querySelector('[value="adult_maker"]').closest('label').hidden = true;
  }
}

async function start() {
  const { data, error } = await supabase.rpc('creation_station_agreement');
  if (error || !data) {
    sections($('notice-body'), [['We could not load this page', 'Please check your connection and reload.']]);
    $('agreement-body').replaceChildren();
    return;
  }
  doc = data;
  sections($('notice-body'), doc.notice);
  sections($('agreement-body'), doc.agreement);
  if (!doc.children_open) {
    $('children-closed').hidden = false;
    for (const input of $('sign-form').querySelectorAll('[value="parent"],[value="guardian"]')) input.disabled = true;
  }

  const { data: { session } } = await supabase.auth.getSession();
  if (!session) {
    const back = `creation-station-agreement.html${offer ? `?offer=${offer}` : ''}#sign`;
    $('sign-in-link').href = `account.html?returnTo=${encodeURIComponent(back)}`;
    $('sign-in-first').hidden = false;
    return;
  }
  const { data: signatures } = await supabase.from('creation_agreement_signatures')
    .select('signed_at,covers_children').eq('user_id', session.user.id).eq('version', doc.version)
    .is('withdrawn_at', null).order('covers_children', { ascending: false }).order('signed_at', { ascending: false }).limit(1);
  if (signatures?.length) showSigned(signatures[0]);
  else $('sign-form').hidden = false;
}

$('continue-button').onclick = goOn;

$('copy-button').onclick = async () => {
  $('copy-button').disabled = true;
  status('Sending your copy…');
  const sent = await emailCopy();
  status(sent ? 'Sent. Check your email.' : 'We could not send it just now. Please try again later.', !sent);
  $('copy-button').disabled = false;
};

$('sign-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = $('sign-button');
  button.disabled = true;
  status('Saving your signature…');
  const relationship = new FormData($('sign-form')).get('relationship');
  const { data, error } = await supabase.rpc('creation_station_sign_agreement', {
    p_version: doc.version, p_name: $('signer-name').value.trim(), p_relationship: relationship,
  });
  if (error) {
    status(error.message, true);
    button.disabled = false;
    return;
  }
  // The signature is saved. A slow email must not hold up the payment step.
  await Promise.race([emailCopy(), new Promise((done) => setTimeout(done, 4000))]);
  showSigned(data);
  $('sign-form').hidden = true;
  await goOn();
});

start();
