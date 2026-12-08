import { parseArgs } from "node:util";
import { createLogger } from "@pos/config/logger";
import { authenticate, CliError, openContext } from "./context";
import {
  applyImport,
  checkImport,
  formatPlan,
  readRows,
  writeErrorReport,
  writeTemplate,
} from "./menu";
import { listDevices, revokeDevice } from "./devices";
import { addUser, deactivateUser, listUsers, resetPin } from "./users";

/**
 * pnpm cli <command> [options]   (prompt §5.6: configuration without a back office)
 * Every change needs --by "<owner or manager>" and their PIN, and is audited.
 */

const HELP = `Usage: pnpm cli <command> [options]

Menu
  menu:template <file.xlsx|.csv>              Write the import template (W16 columns)
  menu:import <file> [--dry-run]               Check every row, then import only valid rows
        [--no-match] [--no-create-categories] [--deactivate-missing]
        [--errors <file>]                      Write the error rows to fix and upload again
        --by "<name>"                          Owner or manager approving the import

Staff
  user:list
  user:add --name "<name>" --role <owner|manager|cashier|waiter|kitchen> [--mobile <no>] [--pin <4-6 digits>] --by "<name>"
  user:reset-pin --name "<name>" [--pin <4-6 digits>] --by "<name>"
  user:deactivate --name "<name>" --by "<name>"

Devices (pairing happens on the device: open the POS and a manager approves it)
  device:list [--all]                          Paired and waiting devices (--all: revoked too)
  device:revoke (--id <id> | --name "<name>") --by "<name>"
                                               Unpair a lost or replaced device; ends its sessions

Common: --outlet <code> (default MAIN). The PIN is asked for, or read from POS_CLI_PIN.
Print agents (agent:pair, printer:status) arrive in M7; shift:force-close in M3.`;

const log = createLogger({ name: "cli" });

async function main(argv: string[]): Promise<number> {
  const [command, ...rest] = argv;
  if (!command || command === "help" || command === "--help") {
    console.log(HELP);
    return 0;
  }
  const { values, positionals } = parseArgs({
    args: rest,
    allowPositionals: true,
    options: {
      outlet: { type: "string", default: "MAIN" },
      by: { type: "string" },
      name: { type: "string" },
      role: { type: "string" },
      mobile: { type: "string" },
      pin: { type: "string" },
      id: { type: "string" },
      all: { type: "boolean", default: false },
      errors: { type: "string" },
      "dry-run": { type: "boolean", default: false },
      "no-match": { type: "boolean", default: false },
      "no-create-categories": { type: "boolean", default: false },
      "deactivate-missing": { type: "boolean", default: false },
    },
  });

  if (command === "menu:template") {
    const file = positionals[0];
    if (!file) throw new CliError("Give the template file name, e.g. menu-template.xlsx");
    await writeTemplate(file);
    console.log(`Template written to ${file}`);
    return 0;
  }

  const ctx = await openContext(values.outlet!);
  try {
    switch (command) {
      case "menu:import": {
        const file = positionals[0];
        if (!file) throw new CliError("Give the file to import");
        const rows = await readRows(file);
        const options = {
          matchExisting: !values["no-match"],
          createCategories: !values["no-create-categories"],
          deactivateMissing: values["deactivate-missing"]!,
        };
        const check = await checkImport(ctx, rows, options);
        console.log(`${file} · ${rows.length} rows · outlet ${ctx.outletName}\n`);
        console.log(formatPlan(check));
        if (values.errors && check.summary.errors > 0) {
          await writeErrorReport(values.errors, check.rows);
          console.log(`\nError rows written to ${values.errors}`);
        }
        if (values["dry-run"]) {
          console.log("\nDry run: nothing was saved.");
          return check.summary.errors > 0 ? 2 : 0;
        }
        if (check.summary.valid === 0) throw new CliError("No valid rows to import");
        const actor = await authenticate(ctx, values.by);
        const done = await applyImport(ctx, actor, rows, options);
        console.log(
          `\nImported ${done.summary.valid} valid rows (${done.summary.errors} rows with errors skipped).`,
        );
        return 0;
      }
      case "user:list": {
        for (const u of await listUsers(ctx))
          console.log(`${u.role.padEnd(9)} ${u.status.padEnd(9)} ${u.name}`);
        return 0;
      }
      case "user:add": {
        const actor = await authenticate(ctx, values.by);
        const { pin } = await addUser(ctx, actor, {
          name: values.name ?? "",
          role: values.role ?? "",
          mobile: values.mobile,
          pin: values.pin,
        });
        console.log(`Added ${values.name}. PIN (shown once; changed at first login): ${pin}`);
        return 0;
      }
      case "user:reset-pin": {
        const actor = await authenticate(ctx, values.by);
        const { pin } = await resetPin(ctx, actor, values.name ?? "", values.pin);
        console.log(`New PIN for ${values.name} (shown once; changed at next login): ${pin}`);
        return 0;
      }
      case "user:deactivate": {
        const actor = await authenticate(ctx, values.by);
        await deactivateUser(ctx, actor, values.name ?? "");
        console.log(`${values.name} is deactivated; their history is kept.`);
        return 0;
      }
      case "device:list": {
        const fmt = new Intl.DateTimeFormat("en-GB", {
          timeZone: "Asia/Colombo",
          dateStyle: "short",
          timeStyle: "short",
        });
        for (const d of await listDevices(ctx, values.all))
          console.log(
            `${d.id}  ${d.status.padEnd(8)} ${d.kind.padEnd(9)} ${d.name}${d.binding ? ` (${d.binding})` : ""}` +
              (d.lastSeenAt ? ` · last seen ${fmt.format(d.lastSeenAt)}` : ""),
          );
        return 0;
      }
      case "device:revoke": {
        const actor = await authenticate(ctx, values.by);
        const d = await revokeDevice(ctx, actor, { id: values.id, name: values.name });
        console.log(`${d.name} is unpaired. It must be paired again before anyone can use it.`);
        return 0;
      }
      default:
        throw new CliError(`Unknown command "${command}". Run pnpm cli help`);
    }
  } finally {
    await ctx.close();
  }
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (err: unknown) => {
    if (err instanceof CliError || (err instanceof Error && err.name === "EnvValidationError")) {
      console.error(err.message);
    } else {
      log.error({ err }, "cli failed");
    }
    process.exit(1);
  },
);
