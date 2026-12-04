/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";

import { Node, Pod } from "@freelensapp/kube-object";
import { act } from "@testing-library/react";
import { observable, runInAction } from "mobx";
import directoryForKubeConfigsInjectable from "../../../common/app-paths/directory-for-kube-configs/directory-for-kube-configs.injectable";
import directoryForUserDataInjectable from "../../../common/app-paths/directory-for-user-data/directory-for-user-data.injectable";
import { Cluster } from "../../../common/cluster/cluster";
import requestAllNodeMetricsInjectable from "../../../common/k8s-api/endpoints/metrics.api/request-metrics-for-all-nodes.injectable";
import isTableColumnHiddenInjectable from "../../../features/user-preferences/common/is-table-column-hidden.injectable";
import hostedClusterInjectable from "../../cluster-frame-context/hosted-cluster.injectable";
import { getDiForUnitTesting } from "../../getDiForUnitTesting";
import subscribeStoresInjectable from "../../kube-watch-api/subscribe-stores.injectable";
import storesAndApisCanBeCreatedInjectable from "../../stores-apis-can-be-created.injectable";
import { renderFor } from "../test-utils/renderFor";
import loadPodsFromAllNamespacesInjectable from "../workloads-pods/load-pods-from-all-namespaces.injectable";
import podStoreInjectable from "../workloads-pods/store.injectable";
import { NodesRoute } from "./route";
import nodeStoreInjectable from "./store.injectable";

import type { PodPhase } from "@freelensapp/kube-object";

import type { MockInstance } from "vitest";

import type { DiRender } from "../test-utils/renderFor";
import type { PodStore } from "../workloads-pods/store";

const createNode = (name: string) =>
  new Node({
    apiVersion: "v1",
    kind: "Node",
    metadata: { name, uid: `${name}-uid`, resourceVersion: "1", selfLink: `/api/v1/nodes/${name}` },
    spec: {},
    status: { allocatable: { pods: "110" } },
  });

const createPod = (name: string, nodeName: string, phase: PodPhase) =>
  new Pod({
    apiVersion: "v1",
    kind: "Pod",
    metadata: {
      name,
      uid: `${name}-uid`,
      resourceVersion: "1",
      namespace: "default",
      selfLink: `/api/v1/namespaces/default/pods/${name}`,
    },
    spec: { nodeName, containers: [] },
    status: { phase, conditions: [], podIP: "10.0.0.1", startTime: "2026-01-01T00:00:00Z" },
  });

describe("<NodesRoute />", () => {
  let render: DiRender;
  let getStatusPhase: MockInstance;
  let podStore: PodStore;

  beforeEach(() => {
    // Before the pods are made: their constructor binds the methods.
    getStatusPhase = vi.spyOn(Pod.prototype, "getStatusPhase");

    const podsOfNode = [
      createPod("running", "node-1", "Running"),
      createPod("pending", "node-1", "Pending"),
      createPod("succeeded", "node-1", "Succeeded"),
      createPod("failed", "node-1", "Failed"),
    ];
    const podsOfOtherNodes = Array.from({ length: 20 }, (_, index) =>
      createPod(`elsewhere-${index}`, `node-not-listed-${index}`, "Running"),
    );
    const di = getDiForUnitTesting();

    di.override(directoryForUserDataInjectable, () => "/some-user-store-path");
    di.override(directoryForKubeConfigsInjectable, () => "/some-kube-configs");
    di.override(storesAndApisCanBeCreatedInjectable, () => true);
    di.override(isTableColumnHiddenInjectable, () => () => false);
    di.override(
      hostedClusterInjectable,
      () =>
        new Cluster({
          contextName: "some-context-name",
          id: "some-cluster-id",
          kubeConfigPath: "/some-path-to-a-kubeconfig",
        }),
    );
    di.override(subscribeStoresInjectable, () => () => () => {});
    di.override(loadPodsFromAllNamespacesInjectable, () => () => {});
    di.override(requestAllNodeMetricsInjectable, () => () => new Promise(() => {}));

    const nodeStore = di.inject(nodeStoreInjectable);

    nodeStore.loadKubeMetrics = async () => {};
    nodeStore.items = observable.array([createNode("node-1"), createNode("node-without-pods")]);
    nodeStore.isLoaded = true;

    podStore = di.inject(podStoreInjectable);

    podStore.items = observable.array([...podsOfOtherNodes, ...podsOfNode]);
    podStore.isLoaded = true;

    render = renderFor(di);
  });

  afterEach(() => {
    getStatusPhase.mockRestore();
  });

  it("counts the pods of a node that have not terminated", () => {
    const result = render(<NodesRoute />);

    expect(result.getByText("2 / 110")).toBeInTheDocument();
    expect(result.getByText("0 / 110")).toBeInTheDocument();
  });

  it("shows no pod count until the pods are loaded", () => {
    podStore.isLoaded = false;

    const result = render(<NodesRoute />);

    expect(result.queryByText("2 / 110")).not.toBeInTheDocument();
    expect(result.queryByText("0 / 110")).not.toBeInTheDocument();
  });

  it("follows the pods as they change while the list is open", () => {
    const result = render(<NodesRoute />);

    act(() =>
      runInAction(() => {
        podStore.items.replace(
          podStore.items
            .map((pod) => (pod.getName() === "running" ? createPod("running", "node-1", "Failed") : pod))
            .concat(createPod("scheduled", "node-without-pods", "Pending")),
        );
      }),
    );

    expect(result.getAllByText("1 / 110")).toHaveLength(2);

    act(() =>
      runInAction(() => {
        podStore.items.replace(podStore.items.filter((pod) => pod.getName() !== "pending"));
      }),
    );

    expect(result.getByText("0 / 110")).toBeInTheDocument();
    expect(result.getByText("1 / 110")).toBeInTheDocument();
  });

  it("reads the phase of no pod of a node it does not list", () => {
    render(<NodesRoute />);

    const podsRead = new Set(getStatusPhase.mock.contexts.map((pod) => (pod as Pod).getName()));

    expect(podsRead.size).toBeGreaterThan(0);
    expect([...podsRead].filter((name) => name.startsWith("elsewhere-"))).toEqual([]);
  });
});
