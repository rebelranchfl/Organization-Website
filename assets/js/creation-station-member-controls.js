// AI-Agent: Claude Code (Claude Opus 5.6)
// Membership status, cancel button, and signed-agreement reminder. Used on the
// Creation Station account page and the membership status page.
import { supabase } from './supabase-client.js';

const PLANS = {
  young_creator_family: ['Creation Station Studio', '$9.99'],
  creator_website: ['Studio + Landing Page', '$19.99'],
  club: ['Creation Station Club', '$49.99'],
  club_studio_bundle: ['Club + Studio', '$54.99'],
  club_all_access_bundle: ['Club + Studio + Landing Page', '$59.99'],
};
const day = (iso) => new Date(iso).toLocaleDateString(undefined, { dateStyle: 'long' });

/** Calls the family function and returns its answer, or throws an Error with words a person can read. */
export async function familyAction(body) {
  const { data, error } = await supabase.functions.invoke('creation-station-family', { body });
  if (!error) return data;
  const answer = await error.context?.json?.().catch(() => null);
  throw new Error(answer?.error || 'That did not go through. Please check your connection and try again.');
}

/** Draws the membership panel. Returns false when this account has no Creation Station membership. */
export async function showMembership(container, userId) {
  const { data, error } = await supabase.from('memberships')
    .select('offer_code,membership_status,ends_at,next_billing_at,cancel_requested_at,provider_subscription_id')
    .eq('user_id', userId).eq('program_code', 'creation_station').neq('membership_status', 'pending')
    .order('created_at', { ascending: false }).limit(1).maybeSingle();
  if (error) {
    container.textContent = 'We could not load your membership right now.';
    return true;
  }
  if (!data) return false;

  const [name, price] = PLANS[data.offer_code] || ['Creation Station', ''];
  const ended = data.ends_at && Date.parse(data.ends_at) <= Date.now();
  const line = document.createElement('p');
  if (ended) line.textContent = `Your ${name} membership ended on ${day(data.ends_at)}. Your things are deleted 30 days after that. Rejoin before then to keep them.`;
  else if (data.cancel_requested_at) line.textContent = `Your ${name} membership is canceled. PayPal will not charge you again. You can use it through ${day(data.ends_at)}.`;
  else if (data.membership_status === 'past_due') line.textContent = `PayPal could not take your ${name} payment. Fix it in PayPal by ${day(data.ends_at)} to keep access.`;
  else if (data.membership_status === 'suspended') line.textContent = `Your ${name} membership is paused in PayPal.`;
  else line.textContent = `${name}${price ? `, ${price} a month` : ''}. ${data.next_billing_at ? `PayPal charges you next on ${day(data.next_billing_at)}, then` : 'PayPal charges you'} every month until you cancel.`;
  container.replaceChildren(line);

  if (data.provider_subscription_id && !data.cancel_requested_at && !['canceled', 'expired'].includes(data.membership_status)) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'danger-button btn';
    button.textContent = 'Cancel My Membership';
    const answer = document.createElement('p');
    answer.setAttribute('role', 'status');
    let asked = false;
    button.onclick = async () => {
      if (!asked) {
        asked = true;
        button.textContent = 'Yes, Cancel It';
        answer.textContent = 'You keep access until the end of the month you paid for. Press again to cancel.';
        return;
      }
      button.disabled = true;
      answer.textContent = 'Canceling with PayPal…';
      try {
        await familyAction({ action: 'cancel_membership' });
        await showMembership(container, userId);
      } catch (problem) {
        answer.textContent = problem.message;
        button.disabled = false;
      }
    };
    container.append(button, answer);
  }
  return true;
}
