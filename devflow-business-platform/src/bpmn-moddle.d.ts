declare module "bpmn-moddle" {
  export interface ModdleElement {
    $type: string;
    id?: string;
    name?: string;
    [key: string]: unknown;
    get(name: string): unknown;
    set(name: string, value: unknown): void;
  }
  export class BpmnModdle {
    constructor(extensions?: Record<string, unknown>);
    create(type: string, attributes?: Record<string, unknown>): ModdleElement;
    fromXML(xml: string): Promise<{
      rootElement: ModdleElement;
      elementsById: Record<string, ModdleElement>;
      warnings: Array<{ message: string }>;
    }>;
    toXML(
      element: ModdleElement,
      options?: { format: boolean },
    ): Promise<{ xml: string }>;
  }
}
