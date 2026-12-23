/**
 * `demand-calls-v1`: structured, non-addressed demand solicitations (S0 contract).
 *
 * A call asks for a use requirement, quantity, place, deadline and budget; it names no supplier.
 * Offers are separate records; accepting one creates an ordinary `agreements-v1` agreement (the
 * commerce step wires that). S0 freezes the record shapes, validators, the brief-line formatter
 * port and the contract for the trial-suggestion menu's demand hints; S4 adds the pure decisions
 * and wires the world adapter, menus and stakes routing.
 */
import { assertRequirement, type Requirement } from '@aivilization/industry';
import { assertServiceEffect, type ServiceEffect } from '@aivilization/services';

const isFinite = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);
