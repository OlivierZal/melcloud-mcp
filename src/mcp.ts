import { type CallToolResult, McpServer } from '@modelcontextprotocol/server'
import {
  ClassicOperationMode,
  ClassicTemperature,
  classicCoolModes,
  joinFailures,
} from '@olivierzal/melcloud-api'
import { z } from 'zod'

import manifest from '../package.json' with { type: 'json' }
import type { Melcloud } from './melcloud/clients.ts'
import { readAtaGroup, writeAtaGroup } from './melcloud/group.ts'
import {
  ACCOUNT_NAMES,
  ACCOUNT_STATUSES,
  listAtaZones,
} from './melcloud/targets.ts'
import {
  type OperationModeName,
  FAN_SPEEDS,
  HORIZONTAL_VANES,
  OPERATION_MODES,
  VERTICAL_VANES,
} from './melcloud/vocabulary.ts'

// What follows a write once it is over, whatever came of it, before the
// tool answers: the host's business, which tells Homey (`src/index.ts`).
type OnWriteSettled = () => void

// How a tool opens both MELCloud accounts for one call.
type OpenMelcloud = (abortSignal: AbortSignal) => Promise<Melcloud>

type ToolOutput = Record<string, unknown>

// A connector call is given fifteen seconds by the widgets that use it:
// every MELCloud request of a call ends before that.
const CALL_TIMEOUT_MS = 12_000

const HALF_DEGREE = 0.5

// What no one tool's description can say: the order the three go in, and
// what holds for all of them. A client reads it once, when it initializes,
// before any tool. A widget calls the tools itself and reads none of it.
const INSTRUCTIONS = [
  'These tools reach the air-to-air units of the MELCloud Classic and MELCloud Home accounts, by zone: a building, a floor, an area or a single unit.',
  'Call list_ata_zones first: get_ata_group_state and update_ata_group_state take a zone id from its list and nothing else.',
  'update_ata_group_state changes every unit of its zone at once (for a building, every unit of the house) and answers what was asked, not what the units hold: MELCloud takes a moment to apply a change, so a read made at once may still show the former values.',
  'Temperatures are in degrees Celsius.',
  'Every answer says where each account stands: a zone of an account that is signed_out is out of reach for now, not gone.',
].join(' ')

const accountsSchema = z
  .object({ classic: z.enum(ACCOUNT_STATUSES), home: z.enum(ACCOUNT_STATUSES) })
  .describe(
    'Where each MELCloud account stands. Its zones are listed only when it is signed_in; signed_out means MELCloud refused the sign-in or did not answer in time; not_configured means the connector holds no credentials for it',
  )

const zonesSchema = z
  .array(
    z.object({
      id: z.string().describe('The zone id the group tools take'),
      level: z
        .number()
        .int()
        .describe(
          'The nesting depth: 0 for a building, more for what it holds',
        ),
      name: z.string(),
    }),
  )
  .describe('The zones in display order, each right before what it holds')

const stateSchema = z
  .object({
    fanSpeed: z.enum(FAN_SPEEDS).nullable(),
    operationMode: z.enum(OPERATION_MODES).nullable(),
    power: z.boolean().nullable(),
    setTemperature: z.number().nullable().describe('In degrees Celsius'),
    vaneHorizontal: z.enum(HORIZONTAL_VANES).nullable(),
    vaneVertical: z.enum(VERTICAL_VANES).nullable(),
  })
  .describe(
    'A null field is one that has no single value here: the units of the zone disagree on it, or a unit holds a value this list does not name',
  )

const unitsSchema = z
  .array(
    z.looseObject({
      name: z.string(),
      operationMode: z.enum(OPERATION_MODES).nullable(),
      power: z.boolean(),
      reachable: z
        .boolean()
        .describe(
          'Whether the unit talks to MELCloud. Its other values are otherwise the last MELCloud knew',
        ),
      roomTemperature: z.number().nullable().describe('In degrees Celsius'),
      zoneId: z.string().describe('The unit alone, as a zone'),
    }),
  )
  .describe('Each unit of the zone, in the order of the zone list')

// Whether a mode can cool, by the SDK's own set: the one reading both the
// names below and the rule of a change go by.
const canCool = (mode: OperationModeName): boolean =>
  classicCoolModes.has(ClassicOperationMode[mode])

// The modes that can cool, by name, in the order of the list.
const COOL_MODE_NAMES = OPERATION_MODES.filter((mode) => canCool(mode)).join(
  ', ',
)

// The two rules a change is refused for. Each text is the refusal's own
// and the one the tool is read with, so the two cannot part.
const AT_LEAST_ONE = 'Give at least one setting to change'
const COOLING_FLOOR = `A mode that can cool takes ${String(ClassicTemperature.coolingMin)} °C or more`

// Each setting says what it is where a caller fills it in. A rule of the
// change is said there too: the schema a client lists carries no rule
// that spans two fields, and a caller would learn it from a refusal.
const updateFields = {
  fanSpeed: z.enum(FAN_SPEEDS).optional().describe('The speed of the fan'),
  operationMode: z
    .enum(OPERATION_MODES)
    .optional()
    .describe(
      `The mode the units are to run in. The modes that can cool: ${COOL_MODE_NAMES}`,
    ),
  power: z.boolean().optional().describe('Whether the units are to be on'),
  setTemperature: z
    .number()
    .min(ClassicTemperature.min)
    .max(ClassicTemperature.max)
    .multipleOf(HALF_DEGREE)
    .optional()
    .describe(
      `The target temperature, in degrees Celsius, on the half degree, from ${String(ClassicTemperature.min)} to ${String(ClassicTemperature.max)}. ${COOLING_FLOOR}: a change that names one with a lower temperature is refused`,
    ),
  vaneHorizontal: z
    .enum(HORIZONTAL_VANES)
    .optional()
    .describe('Where the air goes from side to side'),
  vaneVertical: z
    .enum(VERTICAL_VANES)
    .optional()
    .describe('Where the air goes between up and down'),
}

const zoneIdSchema = z.string().min(1).describe('A zone id from the zone list')

// The answers are loose objects: a client may check one against the tools
// it listed before the last deployment, and would refuse a field added
// since if the schema were closed on its own.
const listOutputSchema = z.looseObject({
  accounts: accountsSchema,
  zones: zonesSchema,
})

const readInputSchema = z.object({
  includeUnits: z
    .boolean()
    .optional()
    .describe(
      'Whether to answer with each unit of the zone too: its room temperature, its mode, whether it is on and whether it talks to MELCloud',
    ),
  includeZones: z
    .boolean()
    .optional()
    .describe('Whether to answer with the zone list too, in the same call'),
  zoneId: zoneIdSchema,
})

const readOutputSchema = z.looseObject({
  accounts: accountsSchema,
  memberModes: z
    .array(z.enum(OPERATION_MODES))
    .describe('The operation mode of each unit of the zone that is on'),
  state: stateSchema,
  units: unitsSchema.optional(),
  zoneId: z.string(),
  zones: zonesSchema.optional(),
})

// A change names its zone and at least one setting. A mode that can cool,
// when the change names one, raises the floor of the temperature it names
// with it: the rule of the Homey widget, whose floor follows the mode the
// person CHOSE. A temperature named alone is left to the units' own
// limits, the zone's mode being theirs to know.
const updateInputSchema = z
  .object({ ...updateFields, zoneId: zoneIdSchema })
  .refine(
    (input) =>
      Object.entries(input).some(
        ([key, value]) => key !== 'zoneId' && value !== undefined,
      ),
    { error: AT_LEAST_ONE },
  )
  .refine(
    ({ operationMode, setTemperature }) =>
      operationMode === undefined ||
      setTemperature === undefined ||
      !canCool(operationMode) ||
      setTemperature >= ClassicTemperature.coolingMin,
    { error: COOLING_FLOOR, path: ['setTemperature'] },
  )

const updateOutputSchema = z.looseObject({
  accounts: accountsSchema,
  requested: z
    .object(updateFields)
    .describe(
      'The settings this call asked for. A unit holds a setting within its own limits: read the zone to see what the units hold',
    ),
  zoneId: z.string(),
})

const toResult = (output: ToolOutput): CallToolResult => ({
  content: [{ text: JSON.stringify(output), type: 'text' }],
  structuredContent: output,
})

// A failure is a text alone, so it says where each account stands too:
// what a caller needs to tell a zone that is gone from an account that did
// not answer.
const toFailure = (
  error: unknown,
  accounts?: Melcloud['accounts'],
): CallToolResult => {
  const { message } = joinFailures(error)
  return {
    content: [
      {
        text:
          accounts === undefined
            ? message
            : `${message} (${ACCOUNT_NAMES.classic}: ${accounts.classic}, ${ACCOUNT_NAMES.home}: ${accounts.home})`,
        type: 'text',
      },
    ],
    isError: true,
  }
}

// Every tool opens the accounts, answers, and closes them whatever
// happened: a session the SDK renewed is written back either way.
const answer = async (
  open: OpenMelcloud,
  run: (melcloud: Melcloud) => Promise<ToolOutput> | ToolOutput,
): Promise<CallToolResult> => {
  let melcloud: Melcloud | null = null
  try {
    melcloud = await open(AbortSignal.timeout(CALL_TIMEOUT_MS))
    return toResult(await run(melcloud))
  } catch (error) {
    return toFailure(error, melcloud?.accounts)
  } finally {
    await melcloud?.close()
  }
}

const registerListTool = (server: McpServer, open: OpenMelcloud): void => {
  server.registerTool(
    'list_ata_zones',
    {
      annotations: { openWorldHint: true, readOnlyHint: true },
      description:
        'List the zones that hold air-to-air units in the MELCloud accounts: buildings, floors, areas and single units, in display order. A house both accounts list under one name appears once, over the units of both. Each id is what the two group tools take.',
      inputSchema: z.object({}),
      outputSchema: listOutputSchema,
      title: 'List air-to-air zones',
    },
    async () =>
      answer(open, (melcloud) => ({
        accounts: melcloud.accounts,
        zones: listAtaZones(melcloud),
      })),
  )
}

const registerReadTool = (server: McpServer, open: OpenMelcloud): void => {
  server.registerTool(
    'get_ata_group_state',
    {
      annotations: { openWorldHint: true, readOnlyHint: true },
      description:
        'Read what the air-to-air units of a zone hold now: power, operation mode, target temperature, fan speed and vane positions. A null field has no single value: the units disagree on it, or one holds a value that has no name here. Ask for the units to read each of them, with its room temperature.',
      inputSchema: readInputSchema,
      outputSchema: readOutputSchema,
      title: 'Read an air-to-air group',
    },
    async ({
      includeUnits: shouldIncludeUnits,
      includeZones: shouldIncludeZones,
      zoneId,
    }) =>
      answer(open, async (melcloud) => {
        const { units, ...group } = await readAtaGroup(melcloud, zoneId)
        return {
          ...group,
          accounts: melcloud.accounts,
          ...(shouldIncludeUnits === true && { units }),
          ...(shouldIncludeZones === true && { zones: listAtaZones(melcloud) }),
        }
      }),
  )
}

// The write says it is a plain one, not one that destroys: a client reads
// that hint to ask before a call, and an iPhone asks a widget for a second
// tap at each change by a tool that says it destroys, or says nothing.
const registerUpdateTool = (
  server: McpServer,
  open: OpenMelcloud,
  onWriteSettled: OnWriteSettled,
): void => {
  server.registerTool(
    'update_ata_group_state',
    {
      annotations: {
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
        readOnlyHint: false,
      },
      description: `Change settings of every air-to-air unit of a zone at once: power, operation mode, target temperature, fan speed, vane positions. ${AT_LEAST_ONE}. Only the settings given are changed, and the answer repeats them: a later read shows what the units hold, each within its own limits.`,
      inputSchema: updateInputSchema,
      outputSchema: updateOutputSchema,
      title: 'Update an air-to-air group',
    },
    async ({ zoneId, ...update }) =>
      answer(open, async (melcloud) => {
        await writeAtaGroup(melcloud, {
          onSettled: onWriteSettled,
          update,
          zoneId,
        })
        return { accounts: melcloud.accounts, requested: update, zoneId }
      }),
  )
}

/**
 * The connector's MCP server: three tools over the air-to-air groups of
 * the MELCloud accounts, and what a client is told of them when it
 * initializes. A fresh server answers each request.
 * @param open - Opens both MELCloud accounts for one call.
 * @param onWriteSettled - Called once a write is over, whatever came of it,
 * before the tool answers.
 * @returns The server, its tools registered.
 */
export const createServer = (
  open: OpenMelcloud,
  onWriteSettled: OnWriteSettled,
): McpServer => {
  const server = new McpServer(
    { name: 'melcloud', title: 'MELCloud', version: manifest.version },
    { instructions: INSTRUCTIONS },
  )
  registerListTool(server, open)
  registerReadTool(server, open)
  registerUpdateTool(server, open, onWriteSettled)
  return server
}
