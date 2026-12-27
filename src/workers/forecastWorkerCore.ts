import { createWorld } from '../sim/world';
import type { Body } from '../sim/body';
import type { ShipState } from '../sim/ship';
import {
    forecastCoast,
    forecastManeuver,
    type CoastForecast,
    type ManeuverForecast,
    type ManeuverNode,
} from '../sim/maneuver';

export type ForecastKind = 'coast' | 'maneuver';

export interface ForecastRequestBase {
    kind: ForecastKind;
    seq: number;
    tag: string;
    signature: string;
    bodies: Body[];
    epoch: number;
    t0: number;
    ship: ShipState;
    refBodyId: string;
    horizonDuration: number | null;
}

export type ForecastRequest =
    | (ForecastRequestBase & { kind: 'coast' })
    | (ForecastRequestBase & { kind: 'maneuver'; node: ManeuverNode | null });

export type ForecastResponse =
    | {
          kind: 'coast';
          seq: number;
          tag: string;
          signature: string;
          coast: CoastForecast | null;
      }
    | {
          kind: 'maneuver';
          seq: number;
          tag: string;
          signature: string;
          maneuver: ManeuverForecast | null;
      };

export function executeForecastRequest(request: ForecastRequest): ForecastResponse {
    const world = createWorld(request.bodies, request.epoch);
    if (request.kind === 'coast') {
        return {
            kind: 'coast',
            seq: request.seq,
            tag: request.tag,
            signature: request.signature,
            coast: forecastCoast(
                world,
                request.ship,
                request.t0,
                request.refBodyId,
                request.horizonDuration
            ),
        };
    }
    return {
        kind: 'maneuver',
        seq: request.seq,
        tag: request.tag,
        signature: request.signature,
        maneuver: request.node
            ? forecastManeuver(
                  world,
                  request.ship,
                  request.t0,
                  request.node,
                  request.horizonDuration
              )
            : null,
    };
}
