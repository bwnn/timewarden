/**
 * Typed senders for the only writes the UI performs: the commands in
 * `$core/messages`. Results keep their command-specific type.
 */

import type { Command, CommandResult } from '$core/messages';

/** A command narrowed to one of its union members. */
type CommandWithType<T extends Command['type']> = Command & { type: T };

export async function send<T extends Command['type']>(
    command: CommandWithType<T>,
): Promise<CommandResult<T>> {
    return (await browser.runtime.sendMessage(command)) as CommandResult<T>;
}
