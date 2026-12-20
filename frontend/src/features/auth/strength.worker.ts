import { ZxcvbnFactory } from "@zxcvbn-ts/core";
import { adjacencyGraphs, dictionary as common } from "@zxcvbn-ts/language-common";
import { dictionary as english } from "@zxcvbn-ts/language-en";
import { dictionary as turkish } from "@zxcvbn-ts/language-tr";
import type { StrengthRequest, StrengthResponse } from "./passwordCheck";

const zxcvbn = new ZxcvbnFactory({
  dictionary: { ...common, ...english, ...turkish },
  graphs: adjacencyGraphs,
});

self.onmessage = ({ data }: MessageEvent<StrengthRequest>) => {
  const response: StrengthResponse = zxcvbn.check(data.password, data.knownWords).score;
  self.postMessage(response);
};
