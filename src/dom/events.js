/** Tell the component's containers something happened: dispatches a bubbling event named `name` with `detail`. */
export const emit = (host, name, detail) => host.dispatchEvent(new CustomEvent(name, { bubbles: true, detail }));
