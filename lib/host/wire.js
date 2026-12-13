/**
 * Convert one DSH model request into a llama-server `/v1/chat/completions`
 * request body, and the model's thinking control into picker efforts.
 * @module dsh-llama-cpp/host/wire
 */
import { offloadedImageText, textOnlyImageText } from '@deepseek-ai/dsh-llm';
/**
 * Decide how the picker controls thinking for a model.
 * @param control - the model's `thinkingControl` setting.
 * @param runtime - what the chat template reported.
 * @returns the thinking control to offer.
 */
export function resolveThinking(control, runtime) {
    switch (control) {
        case 'none': return { kind: 'none' };
        case 'toggle': return { kind: 'toggle' };
        case 'levels': return { kind: 'levels', levels: runtime.reasoningLevels.length > 0 ? runtime.reasoningLevels : ['low', 'medium', 'high'] };
        case 'auto':
            if (runtime.reasoningLevels.length > 0)
                return { kind: 'levels', levels: runtime.reasoningLevels };
            return runtime.thinking ? { kind: 'toggle' } : { kind: 'none' };
    }
}
const capitalize = (value) => value.charAt(0).toUpperCase() + value.slice(1);
/**
 * Picker efforts for a thinking control.
 * @param thinking - the resolved control.
 * @returns efforts in display order, or undefined when the picker offers none.
 */
export function effortsOf(thinking) {
    const effort = (id, name) => ({ id: id, name });
    switch (thinking.kind) {
        case 'none': return undefined;
        case 'toggle': return [effort('off', 'Off'), effort('on', 'On')];
        case 'levels': return [effort('off', 'Off'), ...thinking.levels.map(level => effort(level, capitalize(level)))];
    }
}
/**
 * Request fields that carry the selected effort.
 * @param thinking - the resolved control.
 * @param effort - the selected effort id, if any.
 * @returns fields to merge into the request body.
 */
export function thinkingFields(thinking, effort) {
    if (effort === undefined)
        return {};
    switch (thinking.kind) {
        case 'none': return {};
        case 'toggle': return { chat_template_kwargs: { enable_thinking: effort !== 'off' } };
        case 'levels': return effort === 'off' ? { reasoning_effort: 'none' } : { reasoning_effort: effort };
    }
}
/**
 * The request version of a stored image for a local server: the normalized
 * image as it is, since llama-server has no request byte limit to meet.
 * @param ref - the stored image.
 * @returns its own dimensions and size as both byte budgets.
 */
export function requestImageTarget(ref) {
    return { width: ref.width, height: ref.height, maxImageBytes: ref.bytes, imageTargetBytes: ref.bytes };
}
function textOf(content) {
    return content.filter(block => block.type === 'text').map(block => block.text).join('\n\n');
}
function systemReminder(text) {
    return `<system-reminder>\n${text.replaceAll('</system-reminder>', '<\\/system-reminder>')}\n</system-reminder>`;
}
/** Convert user-side blocks; images become data URLs when the model sees images. */
async function userParts(content, target, signal) {
    const parts = [];
    for (const block of content) {
        switch (block.type) {
            case 'text':
                if (block.text !== '')
                    parts.push({ type: 'text', text: block.text });
                break;
            case 'image':
                if (block.offloaded === true) {
                    parts.push({ type: 'text', text: offloadedImageText(block.attachment) });
                }
                else if (!target.vision || target.readImage === undefined) {
                    parts.push({ type: 'text', text: textOnlyImageText(block.attachment) });
                }
                else {
                    const image = await target.readImage(block.attachment, signal);
                    parts.push({ type: 'image_url', image_url: { url: `data:${image.mediaType};base64,${Buffer.from(image.data).toString('base64')}` } });
                }
                break;
            case 'file':
                parts.push({ type: 'text', text: `[file ${block.attachment.name ?? 'attachment'}]` });
                break;
            default:
                // Reasoning, tool calls and tool-list changes have no user-side form.
                break;
        }
    }
    return parts;
}
/** Collapse parts to a plain string when there is no image. */
function contentOf(parts) {
    return parts.every(part => part.type === 'text') ? parts.map(part => part.text).join('\n\n') : parts;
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
export async function chatMessages(options, target) {
    const system = options.system !== undefined && options.system !== '' ? [options.system] : [];
    const out = [];
    let leading = true;
    let pendingToolImages = [];
    const pushUser = (parts) => {
        if (parts.length === 0)
            return;
        const last = out[out.length - 1];
        if (last?.role === 'user' && last.content !== null) {
            const previous = typeof last.content === 'string' ? [{ type: 'text', text: last.content }] : last.content;
            last.content = contentOf([...previous, ...parts]);
            return;
        }
        out.push({ role: 'user', content: contentOf(parts) });
    };
    const flushToolImages = () => {
        if (pendingToolImages.length === 0)
            return;
        pushUser([{ type: 'text', text: 'Images returned by the tool calls above:' }, ...pendingToolImages]);
        pendingToolImages = [];
    };
    for (const message of options.messages) {
        if (message.role !== 'tool')
            flushToolImages();
        switch (message.role) {
            case 'system':
            case 'developer': {
                const text = textOf(message.content);
                if (text === '')
                    break;
                if (leading)
                    system.push(text);
                else
                    pushUser([{ type: 'text', text: systemReminder(text) }]);
                break;
            }
            case 'user':
                leading = false;
                pushUser(await userParts(message.content, target, options.signal));
                break;
            case 'assistant': {
                leading = false;
                const text = textOf(message.content);
                const reasoning = message.content.filter(block => block.type === 'reasoning').map(block => block.text).join('');
                const calls = message.content.filter(block => block.type === 'tool-call');
                out.push({
                    role: 'assistant',
                    content: text === '' && calls.length > 0 ? null : text,
                    ...reasoning === '' ? {} : { reasoning_content: reasoning },
                    ...calls.length === 0 ? {} : {
                        tool_calls: calls.map(call => ({ id: String(call.id), type: 'function', function: { name: call.name, arguments: call.arguments } })),
                    },
                });
                break;
            }
            case 'tool': {
                leading = false;
                const parts = await userParts(message.content, target, options.signal);
                const texts = parts.filter(part => part.type === 'text').map(part => part.text);
                const images = parts.filter(part => part.type === 'image_url');
                const prefix = message.isError === true ? 'Error: ' : '';
                out.push({ role: 'tool', tool_call_id: String(message.toolCallId), content: `${prefix}${texts.join('\n\n')}` || (images.length > 0 ? '(image result follows)' : '') });
                pendingToolImages.push(...images);
                break;
            }
            default:
                break;
        }
    }
    flushToolImages();
    return system.length === 0 ? out : [{ role: 'system', content: system.join('\n\n') }, ...out];
}
/**
 * Build the complete `/v1/chat/completions` body.
 * @param options - the DSH request.
 * @param target - the model facts.
 * @returns the JSON body.
 */
export async function chatRequest(options, target) {
    const tools = (options.tools ?? []).filter(tool => tool.deferLoading !== true);
    return {
        model: target.model,
        messages: await chatMessages(options, target),
        stream: true,
        stream_options: { include_usage: true },
        max_tokens: options.maxTokens ?? target.defaultMaxTokens,
        cache_prompt: true,
        ...options.temperature === undefined ? {} : { temperature: options.temperature },
        ...options.stop === undefined || options.stop.length === 0 ? {} : { stop: options.stop },
        ...tools.length === 0 ? {} : {
            // Parallel calls follow the template's own capability (llama-server's default).
            tools: tools.map(tool => ({ type: 'function', function: { name: tool.name, description: tool.description, parameters: tool.parameters } })),
        },
        ...thinkingFields(target.thinking, options.reasoningEffort === undefined ? undefined : String(options.reasoningEffort)),
    };
}
