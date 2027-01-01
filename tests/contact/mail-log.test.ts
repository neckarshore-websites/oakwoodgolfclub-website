import assert from "node:assert/strict";
import { format } from "node:util";

import nodemailer from "nodemailer";

import { mailErrorCodes } from "../../lib/email/mail-error";
import { sendAutoresponse, sendFormEmail, type SendResult } from "../../lib/email/send";
import { composeContactAutoresponse, composeContactEmail } from "../../lib/email/templates";
import { HONEYPOT_FELD } from "../../lib/forms/honeypot";
import { contactFormSchema } from "../../lib/forms/schemas";
import { KONTAKT } from "../../lib/kontakt-config";
import { startFakeSmtp, type FakeSmtpOptions } from "../helpers/fake-smtp";

/**
 * A failed send may leave an error code in the server log, never the visitor
 * (planning #5012). The two send functions of all three forms run here through the
 * real nodemailer against a mail server of the test's own. What they write to the
 * console is rendered the way Node prints it, so an error object handed to
 * console.error shows its fields here too.
 *
 * The fake server speaks no TLS, so the test drops `requireTLS` from the transport.
 * Everything else about the transport is the shipped one.
 */

const VISITOR = {
  name: "Erika Beispielfrau",
  email: "erika.beispielfrau@besucher.example",
  message: "Vertrauliches Anliegen zur Mitgliedschaft meiner Tochter.",
};
const LOG_METHODS = ["debug", "error", "info", "log", "warn"] as const;

let checks = 0;
async function check(name: string, fn: () => void | Promise<void>): Promise<void> {
  await fn();
  checks++;
  console.log(`ok - ${name}`);
}

async function captured(fn: () => Promise<SendResult>): Promise<{ result: SendResult; log: string[] }> {
  const methods = LOG_METHODS.map((name) => [name, console[name]] as const);
  const log: string[] = [];
  for (const name of LOG_METHODS) console[name] = (...args: unknown[]) => void log.push(format(...args));
  try {
    return { result: await fn(), log };
  } finally {
    for (const [name, method] of methods) console[name] = method;
  }
}

/** Searched for the visitor first, so that a failure says what leaked. */
function assertLog(log: string[], expected: string[]): void {
  const all = log.join("\n");
  for (const [field, value] of Object.entries(VISITOR)) {
    assert.ok(!all.includes(value), `the visitor's ${field} is in the log:\n${all}`);
  }
  assert.ok(!all.includes("@"), `an address is in the log:\n${all}`);
  assert.deepEqual(log, expected);
}

async function main(): Promise<void> {
  const values = contactFormSchema.parse({ ...VISITOR, [HONEYPOT_FELD]: "", consent: "on" });

  // lib/email/client.ts keeps its transport for the life of the process, so one
  // server answers all checks and each check sets how it behaves.
  const behaviour: FakeSmtpOptions = {};
  const smtp = await startFakeSmtp({
    refuseRecipient: (address) => behaviour.refuseRecipient?.(address),
    refuseMessage: (mail) => behaviour.refuseMessage?.(mail),
  });
  const setBehaviour = (next: FakeSmtpOptions) => {
    behaviour.refuseRecipient = next.refuseRecipient;
    behaviour.refuseMessage = next.refuseMessage;
    smtp.mails.length = 0;
  };
  Object.assign(KONTAKT, { smtpHost: "127.0.0.1", smtpPort: smtp.port });
  process.env.SMTP_PASSWORD = "only-for-the-fake-server";
  const createTransport = nodemailer.createTransport as (options: object) => unknown;
  Object.assign(nodemailer, {
    createTransport: (options: object) => createTransport({ ...options, requireTLS: false }),
  });

  const notify = () => captured(() => sendFormEmail(composeContactEmail(values)));
  const confirm = () => captured(() => sendAutoresponse(VISITOR.email, composeContactAutoresponse(values)));

  try {
    await check("both mails arrive and leave nothing in the log", async () => {
      setBehaviour({});
      const first = await notify();
      const second = await confirm();
      assert.deepEqual([first.result, second.result], [{ ok: true }, { ok: true }]);
      assert.deepEqual(smtp.mails.map((mail) => mail.to), [[KONTAKT.empfaenger], [VISITOR.email]]);
      assertLog([...first.log, ...second.log], []);
    });

    await check("the club's mail, recipient refused: codes only", async () => {
      setBehaviour({ refuseRecipient: (address) => `550 5.7.1 <${address}> refuses mail for <${VISITOR.email}>` });
      const { result, log } = await notify();
      assert.deepEqual(result, { ok: false, reason: "smtp-error" });
      assertLog(log, ["[email/send] SMTP failure: EENVELOPE/550"]);
    });

    await check("the club's mail, message refused with a quote from it: codes only", async () => {
      setBehaviour({ refuseMessage: () => `554 5.7.1 spam from ${VISITOR.email}: ${VISITOR.message}` });
      const { result, log } = await notify();
      assert.deepEqual(result, { ok: false, reason: "smtp-error" });
      assertLog(log, ["[email/send] SMTP failure: EMESSAGE/554"]);
    });

    await check("the confirmation, visitor's address refused: codes only", async () => {
      setBehaviour({ refuseRecipient: (address) => `550 5.1.1 <${address}>: user unknown` });
      const { result, log } = await confirm();
      assert.deepEqual(result, { ok: false, reason: "smtp-error" });
      assertLog(log, ["[email/autoresponse] SMTP failure: EENVELOPE/550"]);
    });

    await check("an error without usable codes is called unknown, not quoted", () => {
      assert.equal(mailErrorCodes(new Error(`no route for ${VISITOR.email}`)), "unknown");
      assert.equal(mailErrorCodes(VISITOR.email), "unknown");
      assert.equal(mailErrorCodes(null), "unknown");
      assert.equal(mailErrorCodes({ code: VISITOR.email, responseCode: VISITOR.email }), "unknown");
      assert.equal(mailErrorCodes({ code: "ECONNREFUSED" }), "ECONNREFUSED");
    });
  } finally {
    await smtp.close();
  }

  // The line the estate counter reads (tsx handler in e2e.yml).
  console.log(`${checks} passed, 0 failed`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
