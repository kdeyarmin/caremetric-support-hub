/** Conservative no-action disposition; never treat all machine senders or old unverified email as harmless. */
export function routineNoAction({ snapshot, body, category, reasons, flagged, unread }) {
  if (snapshot?.channel !== 'email' || snapshot.senderVerified !== true || snapshot.sender?.machine !== true
      || category !== 'auto_reply' || !Array.isArray(reasons) || !reasons.includes('auto_reply') || flagged || unread) return false;
  const subject = String(snapshot.subject ?? '');
  if (!/^(?:(?:re|fwd?)\s*:\s*)*(?:automatic reply|auto-?reply|auto response|vacation (?:auto-?)?(?:reply|response)|out of (?:the )?office)\s*[:\-]/i.test(subject.trim())) return false;
  // The automatic sender may still be reporting a real problem; never dispose of a bounce, request or account notice.
  return !/\?|\b(?:action required|verify|confirm|failure|failed|error|urgent|incident|security|password|invoice|payment|billing|cancel|refund|complaint|please|need|request|overdue|expired|suspended)\b/i.test(subject + '\n' + String(body ?? ''));
}

/** Fixed exception language, not a model-generated assertion or a customer's message. */
export function ownerException({ reply, draft, category, channel, senderVerified, template }) {
  if (reply === 'model_refused') return 'The model declined the message; it cannot be safely processed automatically.';
  if (channel === 'email' && senderVerified !== true && ['proposed','answer_proposed'].includes(reply)) return 'The sender address has not been verified; review the proposed reply before any email is sent.';
  if (['security','legal','outage','urgent','billing','cancellation'].includes(category)) return 'This message is in a category requiring authorized review under the current policy; no account or financial change has been made.';
  if (reply === 'machine_sender') return 'An automated sender may contain a business notice; the team could not establish that no action is required.';
  if (reply === 'answers_our_email' || reply === 'internal_sender') return 'This appears to be an internal or vendor correspondence, not a customer question; an authorized next step is needed.';
  if (reply === 'no_route' || reply === 'text_alert_only') return 'There is no authorized automatic response route.';
  if (draft === 'no_guides' || draft === 'no_answer') return 'The reviewed knowledge base did not support a substantive answer; an acknowledgment is not a resolution.';
  if (['budget','unavailable','refused','rejected','phi'].includes(draft)) return 'The automatic drafting checks did not permit a substantive answer.';
  if (reply === 'acknowledgment_approved' || template === 'standard' || template === 'sales') return 'Only an acknowledgment was prepared; a substantive answer is still required.';
  if (reply === 'answer_proposed' || reply === 'proposed') return 'The response requires approval under the current authorization rules.';
  return 'The team could not establish a safe, authorized automatic resolution.';
}

/** No user-provided destination or instruction ever determines the specialist. */
export function specialistFor({ category, sender, channel, channelEnabled, route, vendorFinance = false }) {
  if (category === 'outage') return { agentKey: 'platform_engineer', category: 'outage' };
  if (['urgent','legal','security'].includes(category)) return null;
  if (vendorFinance) return { agentKey: 'account_manager', category: 'billing' };
  if (sender || category === 'auto_reply') return { agentKey: 'chief_of_staff', category: 'business_notice' };
  if (['billing','cancellation'].includes(category)) return { agentKey: 'account_manager', category };
  if (!channelEnabled || !route || ['sms','phone'].includes(channel)) return { agentKey: 'support_concierge', category: 'channel_review' };
  return null;
}
