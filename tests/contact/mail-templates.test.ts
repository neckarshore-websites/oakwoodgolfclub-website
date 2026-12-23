import assert from "node:assert/strict";

import {
  composeContactAutoresponse,
  composeContactEmail,
  composeRenewalAutoresponse,
  composeRenewalEmail,
  composeSignupAutoresponse,
  composeSignupEmail,
  formatReceivedAt,
} from "../../lib/email/templates";
import type {
  ContactFormData,
  RenewalFormData,
  SignupFormData,
} from "../../lib/forms/schemas";

/**
 * House style of the six form mails (Founder, 2026-12-23, after the live test of
 * the contact form on 2026-12-22):
 *
 * 1. No long dash in our own text, in any of the six mails.
 * 2. The three confirmations address the reader with a capital "Du".
 * 3. "Empfangen" in the club's mails is Berlin time, winter and summer.
 *
 * The sample data carries no dash and no "du" of its own, so every hit is ours.
 * Optional fields are empty on purpose: the placeholder is part of the text.
 */

let checks = 0;
function check(name: string, fn: () => void): void {
  fn();
  checks++;
  console.log(`ok - ${name}`);
}

const address = {
  street: "Beispielstraße 1",
  postalCode: "70173",
  city: "Stuttgart",
  country: "Deutschland",
};
const contact = {
  name: "Max Mustermann",
  email: "max@example.com",
  message: "Habe eine Frage zur Mitgliedschaft.",
  consent: "on",
} as unknown as ContactFormData;
const signup = {
  ...contact,
  ...address,
  salutation: "herr",
  handicap: "18,5",
  startDate: "2027-05-01",
  referralSource: "",
  referredBy: "",
  group: "",
  message: "",
} as unknown as SignupFormData;
const renewal = {
  ...contact,
  ...address,
  memberNumber: "OGC-1234",
  handicap: "18,5",
  message: "",
} as unknown as RenewalFormData;

const confirmations = {
  contact: composeContactAutoresponse(contact),
  signup: composeSignupAutoresponse(signup),
  renewal: composeRenewalAutoresponse(renewal),
};
const clubMails = {
  contact: composeContactEmail(contact),
  signup: composeSignupEmail(signup),
  renewal: composeRenewalEmail(renewal),
};

for (const [art, mails] of Object.entries({ confirmation: confirmations, club: clubMails })) {
  for (const [form, mail] of Object.entries(mails)) {
    check(`${form}, ${art} mail: no long dash`, () => {
      assert.doesNotMatch(`${mail.subject}\n${mail.text}`, /[–—]/);
    });
  }
}

for (const [form, mail] of Object.entries(confirmations)) {
  check(`${form}, confirmation: "Du" with a capital letter`, () => {
    assert.doesNotMatch(mail.text, /(?<!\p{L})(du|dir|dich|dein(e|en|em|er|es)?)(?!\p{L})/u);
    assert.match(mail.text, /(?<!\p{L})(Du|Dir|Dein(e|en|em|er|es)?)(?!\p{L})/u);
  });
}

check('"Empfangen" is Berlin time in winter (MEZ) and in summer (MESZ)', () => {
  assert.equal(formatReceivedAt(new Date("2026-12-22T20:22:05Z")), "22.12.2026, 21:22:05 MEZ");
  assert.equal(formatReceivedAt(new Date("2026-07-01T22:30:00Z")), "02.07.2026, 00:30:00 MESZ");
});

for (const [form, mail] of Object.entries(clubMails)) {
  check(`${form}, club mail: the "Empfangen" line uses that format`, () => {
    assert.match(mail.text, /^Empfangen: \d{2}\.\d{2}\.\d{4}, \d{2}:\d{2}:\d{2} MES?Z$/m);
  });
}

console.log(`\n${checks} checks passed`);
