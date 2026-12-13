/**
 * Convert one DSH model request into a llama-server `/v1/chat/completions`
 * request body, and the model's thinking control into picker efforts.
 * @module dsh-llama-cpp/host/wire
 */
import type { GenerateOptions, LlmReasoningEffortInfo } from '@deepseek-ai/dsh-llm';
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment';
import type { ThinkingControl } from '../shared/settings.ts';
import type { RuntimeInfo } from '../shared/status.ts';
/** How thinking is switched for one running model. */
export type Thinking = {
    kind: 'none';
} | {
    kind: 'toggle';
} | {
    kind: 'levels';
    levels: string[];
};
/**
 * Decide how the picker controls thinking for a model.
 * @param control - the model's `thinkingControl` setting.
 * @param runtime - what the chat template reported.
 * @returns the thinking control to offer.
 */
export declare function resolveThinking(control: ThinkingControl, runtime: RuntimeInfo): Thinking;
/**
 * Picker efforts for a thinking control.
 * @param thinking - the resolved control.
 * @returns efforts in display order, or undefined when the picker offers none.
 */
export declare function effortsOf(thinking: Thinking): LlmReasoningEffortInfo[] | undefined;
/**
 * Request fields that carry the selected effort.
 * @param thinking - the resolved control.
 * @param effort - the selected effort id, if any.
 * @returns fields to merge into the request body.
 */
export declare function thinkingFields(thinking: Thinking, effort: string | undefined): Record<string, unknown>;
/** One part of an OpenAI-style message content array. */
export type ChatPart = {
    type: 'text';
    text: string;
} | {
    type: 'image_url';
    image_url: {
        url: string;
    };
};
/** One OpenAI-style chat message. */
export interface ChatMessage {
    role: 'system' | 'user' | 'assistant' | 'tool';
    content: string | ChatPart[] | null;
    reasoning_content?: string;
    tool_calls?: {
        id: string;
        type: 'function';
        function: {
            name: string;
            arguments: string;
        };
    }[];
    tool_call_id?: string;
}
/** The image size and byte budgets DSH 0.3 asks of `imageRequestTarget` and `readImageRequest`. */
export interface ImageRequestTarget {
    width: number;
    height: number;
    /** Hard limit on the encoded bytes. */
    maxImageBytes: number;
    /** Preferred encoded size, no greater than `maxImageBytes`. */
    imageTargetBytes: number;
}
/**
 * The request version of a stored image for a local server: the normalized
 * image as it is, since llama-server has no request byte limit to meet.
 * @param ref - the stored image.
 * @returns its own dimensions and size as both byte budgets.
 */
export declare function requestImageTarget(ref: ImageAttachmentRef): ImageRequestTarget;
/** Reads one image's request bytes (`attachments.readImageRequest`). */
export type ImageReader = (ref: ImageAttachmentRef, signal?: AbortSignal) => Promise<{
    data: Uint8Array;
    mediaType: string;
}>;
/** Facts about the target model the conversion needs. */
export interface WireTarget {
    model: string;
    vision: boolean;
    thinking: Thinking;
    /** Output budget when the request gives none. */
    defaultMaxTokens: number;
    readImage?: ImageReader | undefined;
}
/**
 * Convert the request's history.
 *
 * Leading system and developer text joins the system prompt; later ones
 * become user-side reminders, because many chat templates reject a system
 * message after the first turn. Adjacent user messages merge, since some
 * templates require roles to alternate. Images in tool results follow the
 * group of tool messages as one user message.
 * @param options - the DSH request.
 * @param target - the model facts.
 * @returns OpenAI-style messages.
 */
export declare function chatMessages(options: GenerateOptions, target: WireTarget): Promise<ChatMessage[]>;
/**
 * Build the complete `/v1/chat/completions` body.
 * @param options - the DSH request.
 * @param target - the model facts.
 * @returns the JSON body.
 */
export declare function chatRequest(options: GenerateOptions, target: WireTarget): Promise<Record<string, unknown>>;
