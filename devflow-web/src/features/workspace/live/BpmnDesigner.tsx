import { Modal } from "../components";
import { useEffect, useRef, useState } from "react";
import { useBlocker, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import Modeler from "bpmn-js/lib/Modeler";
import NavigatedViewer from "bpmn-js/lib/NavigatedViewer";
import { BpmnModdle } from "bpmn-moddle";
import {
  BpmnPropertiesPanelModule,
  BpmnPropertiesProviderModule,
} from "bpmn-js-properties-panel";
import descriptor from "../../../shared/api/generated/bpmn-moddle.json";
import {
  BpmnExecutionProperties,
  type BpmnElement,
  type BpmnBusinessObject,
} from "./BpmnExecutionProperties";
import {
  useLiveWorkspace,
  useCommand,
  ErrorNotice,
  capability,
} from "./context";
import { read, row, list, key, str, type Row } from "./client";
import "bpmn-js/dist/assets/diagram-js.css";
import "bpmn-js/dist/assets/bpmn-font/css/bpmn.css";
import "@bpmn-io/properties-panel/dist/assets/properties-panel.css";
import "./bpmn.css";
import { DesignerIcon } from "./DesignerIcon";

export type DesignerChrome = {
  collapsed: boolean;
  onToggleSidebar: () => void;
  onVersions: () => void;
  onSettings: () => void;
  onStart: () => void;
  onClone: () => void;
};

interface Canvas {
  zoom(value?: string | number, center?: string): number;
  resized(): void;
  getRootElement(): BpmnElement;
  scrollToElement(element: BpmnElement): void;
  addMarker(id: string, marker: string): void;
  removeMarker(id: string, marker: string): void;
}
interface Registry {
  get(id: string): BpmnElement | undefined;
  getAll(): BpmnElement[];
}
interface Selection {
  get(): BpmnElement[];
  select(element: BpmnElement | BpmnElement[]): void;
}
interface Stack {
  undo(): void;
  redo(): void;
  canUndo(): boolean;
  canRedo(): boolean;
}
interface Modeling {
  updateProperties(element: BpmnElement, changes: Row): void;
  updateModdleProperties(
    element: BpmnElement,
    target: BpmnBusinessObject,
    changes: Row,
  ): void;
}
type Editor = Modeler | NavigatedViewer;
const MAX_BYTES = 120000;
function download(content: string, filename: string, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type })),
    link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
async function checkXml(xml: string) {
  if (new TextEncoder().encode(xml).length > MAX_BYTES)
    throw Error("BPMN files must be no larger than 120 KB.");
  if (/<!\s*(?:DOCTYPE|ENTITY)|<\?xml-stylesheet/i.test(xml))
    throw Error("DTDs, entities and external stylesheets are not supported.");
  const parsed = await new BpmnModdle({ devflow: descriptor }).fromXML(xml);
  if (parsed.warnings.length)
    throw Error(
      "BPMN import contains unresolved references or unsupported extensions: " +
        parsed.warnings
          .slice(0, 3)
          .map((w) => w.message)
          .join("; "),
    );
  if (!parsed.rootElement.diagrams?.length)
    throw Error("This BPMN file has no diagram layout (BPMN DI).");
}

export function BpmnDesigner({
  version,
  onDirtyChange,
  chrome,
}: {
  version: Row;
  onDirtyChange: (dirty: boolean) => void;
  chrome: DesignerChrome;
}) {
  const { projectId } = useLiveWorkspace();
  const query = useQuery({
    queryKey: ["workspace", projectId, "templateBpmn", key(version)],
    queryFn: () => read("templateBpmn", { versionId: key(version) }),
    refetchInterval: 5000,
    retry: false,
  });
  if (!query.data)
    return query.isPending ? (
      <p role="status">Loading BPMN designer…</p>
    ) : (
      <ErrorNotice error={query.error} />
    );
  return (
    <>
      <ErrorNotice error={query.error} />
      <BpmnEditor
        version={version}
        document={query.data}
        onDirtyChange={onDirtyChange}
        chrome={chrome}
      />
    </>
  );
}

function BpmnEditor({
  version,
  document,
  onDirtyChange,
  chrome,
}: {
  version: Row;
  document: Row;
  onDirtyChange: (dirty: boolean) => void;
  chrome: DesignerChrome;
}) {
  const [initial] = useState(document);
  const [searchParams, setSearchParams] = useSearchParams();
  const [propertiesOpen, setPropertiesOpen] = useState(false),
    [toolsOpen, setToolsOpen] = useState(false);
  const propertiesVisible =
    propertiesOpen || searchParams.get("panel") === "properties";
  function closeProperties() {
    setPropertiesOpen(false);
    if (searchParams.get("panel") === "properties") {
      const next = new URLSearchParams(searchParams);
      next.delete("panel");
      setSearchParams(next, { replace: true });
    }
  }
  const canvasRef = useRef<HTMLDivElement>(null),
    panelRef = useRef<HTMLDivElement>(null),
    fileRef = useRef<HTMLInputElement>(null);
  const importingRef = useRef(false),
    refreshRef = useRef<(() => void) | null>(null);
  const editorRef = useRef<Editor | null>(null),
    live = useRef(false),
    dirtyRef = useRef(false),
    pendingRef = useRef(false),
    selectionRef = useRef<BpmnElement | null>(null);
  const savedXml = useRef(str(initial.xml));
  const snapshot = useRef(str(initial.xml)),
    snapshotSequence = useRef(0);
  const [revision, setRevision] = useState(Number(initial.revision)),
    [dirty, setDirty] = useState(false),
    [pendingJson, setPendingJson] = useState(false);
  const [ready, setReady] = useState(false),
    [error, setError] = useState<unknown>(null),
    [notice, setNotice] = useState("");
  const [selected, setSelected] = useState<BpmnElement | null>(null),
    [entries, setEntries] = useState<BpmnElement[]>([]),
    [propertyRevision, setPropertyRevision] = useState(0);
  const [selectedCount, setSelectedCount] = useState(0);
  const [diagrams, setDiagrams] = useState<
      Array<{ id: string; name?: string }>
    >([]),
    [activeDiagram, setActiveDiagram] = useState("");
  const [history, setHistory] = useState({ undo: false, redo: false }),
    [zoom, setZoom] = useState(100),
    [validation, setValidation] = useState<Row | null>(null);
  const [sourceXml, setSourceXml] = useState<string | null>(null),
    [sourcePending, setSourcePending] = useState(false);
  const sourcePendingRef = useRef(false);
  const action = useCommand();
  const editable =
    capability(version, "canEditDraft") && capability(document, "canEditDraft");
  const conflict = Number(document.revision) !== revision;
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      (dirtyRef.current || sourcePendingRef.current) &&
      currentLocation.pathname !== nextLocation.pathname,
  );

  useEffect(() => {
    onDirtyChange(dirty || conflict || sourcePending);
  }, [dirty, conflict, sourcePending, onDirtyChange]);
  useEffect(() => {
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (dirtyRef.current || sourcePendingRef.current) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", beforeUnload);
    return () => window.removeEventListener("beforeunload", beforeUnload);
  }, []);

  useEffect(() => {
    let disposed = false,
      imported = false;
    const options = {
      container: canvasRef.current!,
      moddleExtensions: { devflow: descriptor },
    };
    const editor: Editor = editable
      ? new Modeler({
          ...options,
          propertiesPanel: { parent: panelRef.current! },
          additionalModules: [
            BpmnPropertiesPanelModule,
            BpmnPropertiesProviderModule,
          ],
        })
      : new NavigatedViewer(options);
    editorRef.current = editor;
    live.current = true;
    const canvas = editor.get<Canvas>("canvas");
    function refreshElements() {
      const definitions = editor.getDefinitions() as unknown as {
        diagrams: Array<{ id: string; name?: string }>;
      };
      setDiagrams(definitions.diagrams);
      setActiveDiagram((previous) =>
        definitions.diagrams.some((diagram) => diagram.id === previous)
          ? previous
          : (definitions.diagrams[0]?.id ?? ""),
      );
      const registered = editor
        .get<Registry>("elementRegistry")
        .getAll()
        .filter((e) => e.businessObject && !e.labelTarget);
      const roots = (
        editor.getDefinitions() as unknown as {
          rootElements: BpmnBusinessObject[];
        }
      ).rootElements.filter((bo) => bo.$type === "bpmn:Process");
      const ids = new Set(registered.map((e) => e.id));
      setEntries([
        ...roots
          .filter((bo) => !ids.has(bo.id))
          .map((bo) => ({ id: bo.id, type: bo.$type, businessObject: bo })),
        ...registered,
      ]);
    }
    function selectCurrent() {
      if (!imported || disposed || importingRef.current) return;
      const chosen = editor.get<Selection>("selection").get();
      setSelectedCount(chosen.length);
      if (chosen.length) setPropertiesOpen(true);
      const element = chosen[0] ?? canvas.getRootElement();
      if (pendingRef.current && element.id !== selectionRef.current?.id) {
        const previous = selectionRef.current;
        if (
          previous &&
          editor.get<Registry>("elementRegistry").get(previous.id)
        )
          editor.get<Selection>("selection").select(previous);
        setError(
          Error(
            "Apply the pending JSON configuration before changing selection.",
          ),
        );
        return;
      }
      selectionRef.current = element;
      setSelected(element);
      setPropertyRevision((v) => v + 1);
    }
    refreshRef.current = () => {
      refreshElements();
      selectCurrent();
    };
    editor.on("selection.changed", selectCurrent);
    editor.on("commandStack.changed", () => {
      if (!imported || disposed || importingRef.current) return;
      dirtyRef.current = true;
      setDirty(true);
      setValidation(null);
      setNotice("");
      const stack = editor.get<Stack>("commandStack");
      setHistory({ undo: stack.canUndo(), redo: stack.canRedo() });
      refreshElements();
      if (!pendingRef.current) setPropertyRevision((v) => v + 1);
      const sequence = ++snapshotSequence.current;
      void editor.saveXML({ format: true }).then((result) => {
        if (!disposed && sequence === snapshotSequence.current && result.xml) {
          snapshot.current = result.xml;
          const changed = result.xml !== savedXml.current || pendingRef.current;
          dirtyRef.current = changed;
          setDirty(changed);
        }
      });
    });
    editor.on("canvas.viewbox.changed", () => {
      if (!disposed) setZoom(Math.round(canvas.zoom() * 100));
    });
    const observer = new ResizeObserver(() => {
      if (imported && !disposed) canvas.resized();
    });
    if (canvasRef.current) observer.observe(canvasRef.current);
    void editor
      .importXML(snapshot.current)
      .then((result) => {
        if (disposed) return;
        if (result.warnings.length)
          throw Error(
            "The diagram could not be imported without warnings. Export the source and repair it before editing.",
          );
        imported = true;
        setReady(true);
        refreshElements();
        canvas.zoom("fit-viewport", "auto");
        selectCurrent();
      })
      .catch((err) => {
        if (!disposed) setError(err);
      });
    return () => {
      disposed = true;
      live.current = false;
      observer.disconnect();
      editor.destroy();
      editorRef.current = null;
    };
  }, [editable]);

  function markDirty() {
    dirtyRef.current = true;
    setDirty(true);
    setValidation(null);
    setNotice("");
  }
  function pendingChanged(pending: boolean) {
    pendingRef.current = pending;
    setPendingJson(pending);
    if (pending) markDirty();
    else setPropertyRevision((v) => v + 1);
  }
  function focus(id: string) {
    const editor = editorRef.current;
    if (!editor || pendingRef.current) return;
    const actual = editor.get<Registry>("elementRegistry").get(id),
      element = actual ?? entries.find((e) => e.id === id);
    if (!element) return;
    if (actual) {
      editor.get<Selection>("selection").select(actual);
      if (
        !["bpmn:Process", "bpmn:Collaboration"].includes(
          actual.businessObject.$type,
        )
      )
        editor.get<Canvas>("canvas").scrollToElement(actual);
    }
    selectionRef.current = element;
    setSelected(element);
    setPropertiesOpen(true);
    setPropertyRevision((v) => v + 1);
  }
  function update(properties: Row) {
    const editor = editorRef.current,
      element = selectionRef.current;
    if (!editor || !element || !editable) return;
    const modeling = editor.get<Modeling>("modeling"),
      actual = editor.get<Registry>("elementRegistry").get(element.id);
    if (actual) modeling.updateProperties(actual, properties);
    else
      modeling.updateModdleProperties(
        editor.get<Canvas>("canvas").getRootElement(),
        element.businessObject,
        properties,
      );
  }
  async function xml() {
    if (pendingRef.current)
      throw Error(
        "Apply the pending JSON configuration before saving or exporting.",
      );
    const result = await editorRef.current!.saveXML({ format: true });
    if (!result.xml) throw Error("No BPMN XML is available.");
    return result.xml;
  }
  async function task(work: () => Promise<void>) {
    setError(null);
    try {
      await work();
    } catch (err) {
      if (live.current) setError(err);
    }
  }
  async function importXml(content: string, isDirty: boolean) {
    await checkXml(content);
    const previous = await editorRef.current!.saveXML({ format: true });
    importingRef.current = true;
    setActiveDiagram("");
    try {
      const result = await editorRef.current!.importXML(content);
      if (result.warnings.length)
        throw Error(
          result.warnings.map((w) => str(row(w).message) || str(w)).join("; "),
        );
      snapshot.current = content;
      importingRef.current = false;
      refreshRef.current?.();
      setHistory({ undo: false, redo: false });
      editorRef.current!.get<Canvas>("canvas").zoom("fit-viewport", "auto");
      pendingRef.current = false;
      setPendingJson(false);
      setPropertyRevision((v) => v + 1);
      dirtyRef.current = isDirty;
      setDirty(isDirty);
      setValidation(null);
      const element = editorRef.current!.get<Canvas>("canvas").getRootElement();
      selectionRef.current = element;
      setSelected(element);
    } catch (err) {
      if (previous.xml) await editorRef.current!.importXML(previous.xml);
      throw err;
    } finally {
      importingRef.current = false;
      refreshRef.current?.();
    }
  }
  function closeSource() {
    if (
      sourcePendingRef.current &&
      !window.confirm("Discard unapplied XML source changes?")
    )
      return;
    sourcePendingRef.current = false;
    setSourcePending(false);
    setSourceXml(null);
  }
  async function saveDraft() {
    const content = await xml();
    await checkXml(content);
    const saved = await action.execute({
      operation: "saveBpmn",
      params: { versionId: key(version) },
      version: revision,
      body: { xml: content },
    });
    snapshot.current = content;
    savedXml.current = content;
    setRevision(Number(saved.revision));
    dirtyRef.current = false;
    setDirty(false);
    setNotice("BPMN draft saved.");
  }
  const disabled = !ready || action.pending;
  return (
    <section
      className={`bpmn-designer ${propertiesVisible ? "properties-open" : ""} ${toolsOpen || propertiesVisible ? "is-editing" : ""}`}
      aria-label="BPMN template designer"
    >
      <nav className="workflow-designer-rail" aria-label="Designer tools">
        <button
          className="workflow-rail-toggle"
          onClick={chrome.onToggleSidebar}
          aria-label={
            chrome.collapsed ? "Show workflow list" : "Hide workflow list"
          }
          title={chrome.collapsed ? "Show workflow list" : "Hide workflow list"}
        >
          <DesignerIcon name={chrome.collapsed ? "right" : "left"} />
        </button>
        <button
          className={propertiesVisible ? "active" : ""}
          onClick={() => setPropertiesOpen(!propertiesVisible)}
          aria-label="Browse workflow elements"
          title="Browse workflow elements"
        >
          <DesignerIcon name="events" />
          <span>Events</span>
        </button>
        <button
          onClick={() => setPropertiesOpen(true)}
          aria-label="Open properties"
          title="Properties"
        >
          <DesignerIcon name="properties" />
          <span>Properties</span>
        </button>
        <button
          className="workflow-rail-settings"
          onClick={chrome.onSettings}
          aria-label="Workflow settings"
          title="Workflow settings"
        >
          <DesignerIcon name="settings" />
        </button>
      </nav>
      <div className="workflow-designer-workspace">
        <header className="workflow-designer-header">
          <div className="workflow-designer-title">
            <h1>{str(version.name)}</h1>
            <p title={key(version)}>{key(version)}</p>
          </div>
          <div className="workflow-header-actions">
            <button
              onClick={chrome.onVersions}
              aria-label="Published Versions"
              title="Published versions"
            >
              <DesignerIcon name="history" />
              <span>Published Versions</span>
            </button>
            <button
              disabled={disabled || pendingJson}
              onClick={() =>
                void task(async () =>
                  download(await xml(), "workflow.bpmn", "application/xml"),
                )
              }
              aria-label="Export Workflow"
              title="Export workflow"
            >
              <DesignerIcon name="export" />
              <span>Export Workflow</span>
            </button>
            <button
              disabled={!editable || disabled || pendingJson}
              onClick={() => fileRef.current?.click()}
              aria-label="Import Workflow"
              title={
                editable
                  ? "Import workflow"
                  : "Clone a draft to import a workflow"
              }
            >
              <DesignerIcon name="import" />
              <span>Import Workflow</span>
            </button>
            <button
              disabled={str(version.status) !== "PUBLISHED"}
              onClick={chrome.onStart}
              aria-label="Start Workflow"
              title={
                str(version.status) === "PUBLISHED"
                  ? "Start workflow"
                  : "Publish this version before starting"
              }
            >
              <DesignerIcon name="play" />
              <span>Start Workflow</span>
            </button>
            <button
              onClick={() =>
                editable ? setPropertiesOpen(true) : chrome.onClone()
              }
              aria-label="Edit"
              title="Edit workflow"
            >
              <DesignerIcon name="edit" />
              <span>Edit</span>
            </button>
            {editable && dirty && (
              <button
                className="workflow-header-save"
                disabled={disabled || pendingJson || conflict}
                onClick={() => void task(saveDraft)}
              >
                {action.pending ? "Saving…" : "Save workflow"}
              </button>
            )}
            <details
              className="bpmn-tools-menu"
              open={toolsOpen}
              onToggle={(event) => setToolsOpen(event.currentTarget.open)}
            >
              <summary aria-label="Modeling tools" title="Modeling tools">
                <DesignerIcon name="more" />
              </summary>
              <div
                className="bpmn-toolbar"
                role="toolbar"
                aria-label="BPMN designer actions"
                onClick={(event) => {
                  if (
                    event.target instanceof Element &&
                    event.target.closest("button")
                  )
                    setToolsOpen(false);
                }}
              >
                {editable && (
                  <>
                    <button
                      className="btn primary"
                      disabled={
                        disabled ||
                        pendingJson ||
                        !dirty ||
                        (conflict && !action.error)
                      }
                      onClick={() => void task(saveDraft)}
                    >
                      {action.pending
                        ? "Saving…"
                        : action.error
                          ? "Retry save"
                          : "Save BPMN draft"}
                    </button>
                    <button
                      className="btn"
                      disabled={disabled || pendingJson}
                      onClick={() =>
                        void task(async () => {
                          const content = await xml();
                          const result = await action.execute({
                            operation: "validateBpmn",
                            params: { versionId: key(version) },
                            body: { xml: content },
                          });
                          setValidation(result);
                          const canvas =
                              editorRef.current!.get<Canvas>("canvas"),
                            registry =
                              editorRef.current!.get<Registry>(
                                "elementRegistry",
                              );
                          for (const item of registry.getAll())
                            canvas.removeMarker(item.id, "bpmn-invalid");
                          for (const issue of list(result.issues))
                            if (registry.get(str(issue.elementId)))
                              canvas.addMarker(
                                str(issue.elementId),
                                "bpmn-invalid",
                              );
                        })
                      }
                    >
                      Validate BPMN
                    </button>
                    <button
                      className="btn"
                      disabled={disabled || pendingJson}
                      onClick={() => fileRef.current?.click()}
                    >
                      Import BPMN
                    </button>
                    <input
                      ref={fileRef}
                      type="file"
                      accept=".bpmn,.xml,application/xml,text/xml"
                      hidden
                      aria-label="Import BPMN file"
                      onChange={(event) => {
                        const file = event.target.files?.[0];
                        event.target.value = "";
                        if (!file) return;
                        void task(async () => {
                          if (file.size > MAX_BYTES)
                            throw Error(
                              "BPMN files must be no larger than 120 KB.",
                            );
                          if (
                            dirtyRef.current &&
                            !window.confirm(
                              "Replace the unsaved diagram with the imported BPMN file?",
                            )
                          )
                            return;
                          await importXml(await file.text(), true);
                          setNotice(
                            "BPMN imported. Save the draft to persist it.",
                          );
                        });
                      }}
                    />
                    <button
                      className="btn"
                      disabled={disabled || pendingJson}
                      onClick={() =>
                        void task(async () => {
                          if (
                            dirtyRef.current &&
                            !window.confirm(
                              "Replace the unsaved diagram with a new blank BPMN process?",
                            )
                          )
                            return;
                          importingRef.current = true;
                          try {
                            await (
                              editorRef.current as Modeler
                            ).createDiagram();
                            const content = await editorRef.current!.saveXML({
                              format: true,
                            });
                            snapshot.current = content.xml || "";
                            setHistory({ undo: false, redo: false });
                          } finally {
                            importingRef.current = false;
                            refreshRef.current?.();
                          }
                          markDirty();
                          editorRef
                            .current!.get<Canvas>("canvas")
                            .zoom("fit-viewport", "auto");
                        })
                      }
                    >
                      New diagram
                    </button>
                    <button
                      className="btn tiny"
                      disabled={disabled || pendingJson || !history.undo}
                      onClick={() =>
                        editorRef.current!.get<Stack>("commandStack").undo()
                      }
                    >
                      Undo
                    </button>
                    <button
                      className="btn tiny"
                      disabled={disabled || pendingJson || !history.redo}
                      onClick={() =>
                        editorRef.current!.get<Stack>("commandStack").redo()
                      }
                    >
                      Redo
                    </button>
                  </>
                )}
                {editable && (
                  <button
                    className="btn"
                    disabled={disabled}
                    onClick={() =>
                      editorRef
                        .current!.get<{ toggle(): void }>("searchPad")
                        .toggle()
                    }
                  >
                    Find element
                  </button>
                )}
                <button
                  className="btn"
                  disabled={disabled}
                  onClick={() => {
                    const root =
                      canvasRef.current?.closest<HTMLElement>(".bpmn-designer");
                    if (!root) return;
                    if (root.ownerDocument.fullscreenElement)
                      void root.ownerDocument.exitFullscreen();
                    else void root.requestFullscreen().catch(setError);
                  }}
                >
                  Fullscreen
                </button>
                {diagrams.length > 1 && (
                  <label className="small">
                    BPMN diagram
                    <select
                      className="select"
                      aria-label="BPMN diagram"
                      value={activeDiagram}
                      disabled={disabled || pendingJson}
                      onChange={(event) =>
                        void task(async () => {
                          const id = event.target.value;
                          importingRef.current = true;
                          try {
                            await editorRef.current!.open(id);
                            setActiveDiagram(id);
                          } finally {
                            importingRef.current = false;
                            refreshRef.current?.();
                          }
                          editorRef
                            .current!.get<Canvas>("canvas")
                            .zoom("fit-viewport", "auto");
                        })
                      }
                    >
                      {diagrams.map((diagram) => (
                        <option key={diagram.id} value={diagram.id}>
                          {diagram.name || diagram.id}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <button
                  className="btn"
                  disabled={disabled || pendingJson}
                  onClick={() =>
                    void task(async () =>
                      download(await xml(), "workflow.bpmn", "application/xml"),
                    )
                  }
                >
                  Export BPMN
                </button>
                <button
                  className="btn"
                  disabled={disabled || pendingJson}
                  onClick={() =>
                    void task(async () => {
                      setSourceXml(await xml());
                      sourcePendingRef.current = false;
                      setSourcePending(false);
                    })
                  }
                >
                  XML source
                </button>
                <button
                  className="btn"
                  disabled={disabled}
                  onClick={() =>
                    void task(async () => {
                      const result = await editorRef.current!.saveSVG();
                      download(result.svg, "workflow.svg", "image/svg+xml");
                    })
                  }
                >
                  Export SVG
                </button>
                <span className="bpmn-save-state" role="status">
                  {dirty
                    ? "Unsaved changes"
                    : editable
                      ? "Saved draft"
                      : "Read-only version"}
                </span>
              </div>
            </details>
          </div>
        </header>
        {conflict && (
          <div className="bpmn-conflict" role="alert">
            <strong>This version changed on the server.</strong> Your local
            diagram is retained. Export it before reloading if needed.{" "}
            <button
              className="btn tiny"
              disabled={disabled}
              onClick={() =>
                void task(async () => {
                  if (
                    dirtyRef.current &&
                    !window.confirm(
                      "Discard local edits and reload the server version?",
                    )
                  )
                    return;
                  await importXml(str(document.xml), false);
                  savedXml.current = str(document.xml);
                  setRevision(Number(document.revision));
                  setNotice("Reloaded the server version.");
                })
              }
            >
              Reload server version
            </button>
          </div>
        )}
        <ErrorNotice error={error} />
        {notice && (
          <p className="bpmn-notice" role="status">
            {notice}
          </p>
        )}
        {!editable && (
          <p className="bpmn-profile-note">
            Published and submitted versions are read-only. Clone this version
            to create an editable draft.
          </p>
        )}
        <div className="bpmn-editor-layout">
          <div className="bpmn-canvas-column">
            <div className="bpmn-canvas-toolbar">
              <div className="bpmn-zoom">
                <button
                  aria-label="Zoom in"
                  title="Zoom in"
                  disabled={disabled}
                  onClick={() =>
                    editorRef
                      .current!.get<Canvas>("canvas")
                      .zoom(Math.min(3, (zoom / 100) * 1.2))
                  }
                >
                  <DesignerIcon name="zoomIn" />
                </button>
                <button
                  aria-label="Zoom out"
                  title="Zoom out"
                  disabled={disabled}
                  onClick={() =>
                    editorRef
                      .current!.get<Canvas>("canvas")
                      .zoom(Math.max(0.2, zoom / 100 / 1.2))
                  }
                >
                  <DesignerIcon name="zoomOut" />
                </button>
                <button
                  aria-label="Fit"
                  title="Fit diagram"
                  disabled={disabled}
                  onClick={() =>
                    editorRef
                      .current!.get<Canvas>("canvas")
                      .zoom("fit-viewport", "auto")
                  }
                >
                  <DesignerIcon name="fit" />
                </button>
                <output className="sr-only">{zoom}%</output>
              </div>
            </div>
            <div
              className="bpmn-canvas"
              ref={canvasRef}
              role="region"
              aria-label="Workflow canvas"
              tabIndex={0}
            />
            <p className="bpmn-help">
              Palette and context menu: create, connect and replace elements.
              Use the hand, lasso and space tools to arrange the diagram.
              Undo/redo, copy/paste, search and subprocess navigation are
              available in the canvas.
            </p>
          </div>
          <aside
            className="bpmn-properties"
            aria-label="BPMN properties"
            hidden={!propertiesVisible}
          >
            <div className="bpmn-properties-title">
              <strong>Properties</strong>
              <button
                className="designer-icon-button"
                aria-label="Close properties"
                onClick={closeProperties}
              >
                <DesignerIcon name="close" />
              </button>
            </div>
            <div className="bpmn-inspector-controls">
              {" "}
              <label className="bpmn-element-select">
                Select element
                <select
                  aria-label="Select BPMN element"
                  value={selected?.id ?? ""}
                  disabled={disabled || pendingJson}
                  onChange={(e) => focus(e.target.value)}
                >
                  <option value="">Choose an element</option>
                  {entries.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.businessObject.name || e.id} ·{" "}
                      {e.businessObject.$type.slice(5)}
                    </option>
                  ))}
                </select>
              </label>
              <div className="bpmn-arrange">
                {editable && (
                  <select
                    className="select"
                    aria-label="Arrange selected elements"
                    value=""
                    disabled={disabled || pendingJson || selectedCount < 2}
                    onChange={(event) => {
                      const choice = event.target.value,
                        elements = editorRef
                          .current!.get<Selection>("selection")
                          .get();
                      if (choice.startsWith("distribute:"))
                        editorRef
                          .current!.get<{
                            trigger: (
                              elements: BpmnElement[],
                              type: string,
                            ) => void;
                          }>("distributeElements")
                          .trigger(elements, choice.slice(11));
                      else
                        editorRef
                          .current!.get<{
                            trigger: (
                              elements: BpmnElement[],
                              type: string,
                            ) => void;
                          }>("alignElements")
                          .trigger(elements, choice);
                    }}
                  >
                    <option value="">Align / distribute</option>
                    {["left", "center", "right", "top", "middle", "bottom"].map(
                      (value) => (
                        <option key={value} value={value}>
                          Align {value}
                        </option>
                      ),
                    )}
                    <option
                      value="distribute:horizontal"
                      disabled={selectedCount < 3}
                    >
                      Distribute horizontally
                    </option>
                    <option
                      value="distribute:vertical"
                      disabled={selectedCount < 3}
                    >
                      Distribute vertically
                    </option>
                  </select>
                )}
              </div>
            </div>
            <div
              ref={panelRef}
              className="bpmn-standard-properties"
              hidden={!editable}
            />
            {!editable && selected && (
              <dl className="bpmn-readonly-properties">
                <dt>Name</dt>
                <dd>{selected.businessObject.name || "Unnamed"}</dd>
                <dt>Identifier</dt>
                <dd>{selected.id}</dd>
              </dl>
            )}
            {selectedCount > 1 ? (
              <p className="bpmn-profile-note">
                Multiple elements selected. Use the alignment controls, or
                select one step to edit its execution settings.
              </p>
            ) : (
              <BpmnExecutionProperties
                key={(selected?.id ?? "none") + ":" + propertyRevision}
                element={selected}
                editable={editable && ready}
                update={update}
                onPending={pendingChanged}
              />
            )}
          </aside>
        </div>
        {validation && (
          <section
            className={`bpmn-validation ${validation.valid ? "valid" : "invalid"}`}
            aria-label="BPMN execution validation"
          >
            <h3>
              {validation.valid
                ? "Ready for publication review"
                : "Saved modeling features require attention before execution"}
            </h3>
            <p>
              {str(validation.profile)} · {str(validation.nodeCount)} nodes ·{" "}
              {str(validation.edgeCount)} sequence flows
            </p>
            {list(validation.issues).map((issue, i) => (
              <button
                key={i}
                className="bpmn-issue"
                onClick={() => focus(str(issue.elementId))}
              >
                {str(issue.elementId) && <code>{str(issue.elementId)}: </code>}
                {str(issue.message)}
              </button>
            ))}
            <ul>
              {(Array.isArray(validation.errors)
                ? validation.errors.map(str)
                : []
              )
                .filter(
                  (message) =>
                    !list(validation.issues).some(
                      (issue) => issue.message === message,
                    ),
                )
                .map((message) => (
                  <li key={message}>{message}</li>
                ))}
            </ul>
          </section>
        )}
        {sourceXml !== null && (
          <Modal
            title="BPMN XML source"
            onClose={closeSource}
            footer={
              <>
                <button className="btn" onClick={closeSource}>
                  {sourcePending ? "Discard source edits" : "Close"}
                </button>
                {editable && (
                  <button
                    className="btn primary"
                    disabled={disabled || !sourcePending}
                    onClick={() =>
                      void task(async () => {
                        await importXml(sourceXml, true);
                        sourcePendingRef.current = false;
                        setSourcePending(false);
                        setSourceXml(null);
                        setNotice(
                          "XML source applied. Save the BPMN draft to persist it.",
                        );
                      })
                    }
                  >
                    Apply XML source
                  </button>
                )}
              </>
            }
          >
            <p className="small muted">
              Inspect the complete BPMN 2.0 model, layout and extension
              attributes. Applying source updates the local diagram; publication
              still requires server validation.
            </p>
            <label>
              BPMN XML
              <textarea
                className="bpmn-source-input"
                aria-label="BPMN XML source"
                spellCheck={false}
                maxLength={MAX_BYTES}
                value={sourceXml}
                readOnly={!editable}
                onChange={(event) => {
                  setSourceXml(event.target.value);
                  sourcePendingRef.current = true;
                  setSourcePending(true);
                }}
              />
            </label>
            <ErrorNotice error={error} />
          </Modal>
        )}
        {blocker.state === "blocked" && (
          <Modal
            title="Unsaved BPMN changes"
            onClose={() => blocker.reset()}
            footer={
              <>
                <button className="btn primary" onClick={() => blocker.reset()}>
                  Stay in designer
                </button>
                <button className="btn" onClick={() => blocker.proceed()}>
                  Discard and leave
                </button>
              </>
            }
          >
            <p>
              Save or export your draft before leaving to keep these changes.
            </p>
          </Modal>
        )}
      </div>
    </section>
  );
}
