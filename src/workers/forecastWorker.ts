import {
    executeForecastRequest,
    type ForecastRequest,
    type ForecastResponse,
} from './forecastWorkerCore';

const scope = globalThis as unknown as {
    onmessage: ((event: MessageEvent<ForecastRequest>) => void) | null;
    postMessage(message: ForecastResponse): void;
};

scope.onmessage = (event) => {
    scope.postMessage(executeForecastRequest(event.data));
};
