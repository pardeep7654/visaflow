export type EmailMessage = {
  template: string;
  subject: string;
  html: string;
  text: string;
};

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

type LayoutInput = {
  preheader: string;
  heading: string;
  paragraphs: string[];
  action?: { label: string; url: string };
  footnote?: string;
  /** Header brand (default "VisaFlow"); agency emails show the agency's name. */
  brand?: string;
  /** Footer line under the card. */
  footer?: string;
};

function layout({ preheader, heading, paragraphs, action, footnote, brand = "VisaFlow", footer = "VisaFlow CRM · Sent because of activity on your account." }: LayoutInput): string {
  const body = paragraphs
    .map((p) => `<p style="margin:0 0 16px;font-size:15px;line-height:24px;color:#334155">${escapeHtml(p)}</p>`)
    .join("");
  const button = action
    ? `<p style="margin:24px 0"><a href="${escapeHtml(action.url)}" style="display:inline-block;background:#1d4ed8;color:#ffffff;text-decoration:none;font-weight:600;font-size:15px;padding:12px 22px;border-radius:8px">${escapeHtml(action.label)}</a></p>
       <p style="margin:0 0 16px;font-size:13px;line-height:20px;color:#64748b">If the button doesn't work, paste this link into your browser:<br><span style="word-break:break-all;color:#1d4ed8">${escapeHtml(action.url)}</span></p>`
    : "";
  const foot = footnote
    ? `<p style="margin:24px 0 0;font-size:13px;line-height:20px;color:#64748b">${escapeHtml(footnote)}</p>`
    : "";
  return `<!doctype html><html><body style="margin:0;background:#f1f5f9;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif">
<span style="display:none;max-height:0;overflow:hidden">${escapeHtml(preheader)}</span>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:32px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px">
<tr><td style="background:#0b1b3f;border-radius:12px 12px 0 0;padding:18px 28px;color:#ffffff;font-weight:700;font-size:17px;letter-spacing:.2px">${escapeHtml(brand)}</td></tr>
<tr><td style="padding:28px">
<h1 style="margin:0 0 16px;font-size:20px;line-height:28px;color:#0f172a">${escapeHtml(heading)}</h1>
${body}${button}${foot}
</td></tr></table>
<p style="font-size:12px;color:#94a3b8;margin:16px 0 0">${escapeHtml(footer)}</p>
</td></tr></table></body></html>`;
}

function textVersion(heading: string, paragraphs: string[], action?: { label: string; url: string }, footnote?: string) {
  return [heading, "", ...paragraphs, ...(action ? ["", `${action.label}: ${action.url}`] : []), ...(footnote ? ["", footnote] : [])].join("\n");
}

function build(template: string, subject: string, input: LayoutInput): EmailMessage {
  return {
    template,
    subject,
    html: layout(input),
    text: textVersion(input.heading, input.paragraphs, input.action, input.footnote),
  };
}

export function verifyEmailTemplate(name: string, url: string): EmailMessage {
  return build("verify-email", "Verify your email for VisaFlow", {
    preheader: "Confirm your email address to activate your account.",
    heading: `Welcome to VisaFlow, ${name}`,
    paragraphs: ["Please confirm your email address to activate your account and set up your agency."],
    action: { label: "Verify email address", url },
    footnote: "This link expires in 24 hours. If you didn't create an account, you can ignore this email.",
  });
}

export function accountExistsTemplate(loginUrl: string, resetUrl: string): EmailMessage {
  return build("account-exists", "Someone tried to register with your email", {
    preheader: "You already have a VisaFlow account.",
    heading: "You already have an account",
    paragraphs: [
      "Someone (hopefully you) tried to create a new VisaFlow account with this email address. You already have an account, so no new account was created.",
      `To sign in, go to ${loginUrl}. If you've forgotten your password, you can reset it below.`,
    ],
    action: { label: "Reset password", url: resetUrl },
    footnote: "If this wasn't you, no action is needed — your account is unchanged.",
  });
}

export function passwordResetTemplate(name: string, url: string): EmailMessage {
  return build("password-reset", "Reset your VisaFlow password", {
    preheader: "Use this link to choose a new password.",
    heading: "Reset your password",
    paragraphs: [`Hi ${name}, we received a request to reset the password for your VisaFlow account.`],
    action: { label: "Choose a new password", url },
    footnote: "This link expires in 1 hour and can be used once. If you didn't request this, you can ignore this email.",
  });
}

export function passwordChangedTemplate(name: string, resetUrl: string): EmailMessage {
  return build("password-changed", "Your VisaFlow password was changed", {
    preheader: "Your password was just changed.",
    heading: "Your password was changed",
    paragraphs: [
      `Hi ${name}, the password for your VisaFlow account was just changed and all other sessions were signed out.`,
      "If you did not make this change, reset your password immediately and contact your agency administrator.",
    ],
    action: { label: "Reset password", url: resetUrl },
  });
}

export function invitationTemplate(input: {
  inviterName: string;
  agencyName: string;
  roleLabel: string;
  branchName: string | null;
  url: string;
  expiresInDays: number;
}): EmailMessage {
  const where = input.branchName ? ` at the ${input.branchName} branch` : "";
  return build("invitation", `${input.inviterName} invited you to ${input.agencyName} on VisaFlow`, {
    preheader: `Join ${input.agencyName} as ${input.roleLabel}.`,
    heading: `Join ${input.agencyName} on VisaFlow`,
    paragraphs: [
      `${input.inviterName} has invited you to join ${input.agencyName} as ${input.roleLabel}${where}.`,
      "VisaFlow is where the team manages leads, clients, documents and visa files.",
    ],
    action: { label: "Accept invitation", url: input.url },
    footnote: `This invitation expires in ${input.expiresInDays} days and can be used once. If you weren't expecting it, you can ignore this email.`,
  });
}

/** Generic notification email (Phase 6): branded, escaped, with a text version. */
export function notificationEmail(input: { template: string; subject: string; heading: string; paragraphs: string[]; action?: { label: string; url: string }; footnote?: string; brand?: string; footer?: string }): EmailMessage {
  return build(input.template, input.subject, {
    preheader: input.paragraphs[0] ?? input.heading,
    heading: input.heading,
    paragraphs: input.paragraphs,
    action: input.action,
    footnote: input.footnote,
    brand: input.brand,
    footer: input.footer,
  });
}

