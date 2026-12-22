import { reasonOfError } from '@aivilization/sim-core';
import { decodeMaterialCommand } from '@aivilization/world';
import { ToolRefusal } from './arguments';
export function parseMaterialCommand(name: string, arguments_: Record<string, unknown>) {
  try {
    return decodeMaterialCommand(name, arguments_);
  } catch (error) {
    throw new ToolRefusal(reasonOfError(error));
  }
}
