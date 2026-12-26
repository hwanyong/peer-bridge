import SwiftUI

// 창 하나에 다섯 단계가 차례로 있다. 끝난 단계는 그대로 남는다
struct ConnectWindow: View {
    @Environment(ConnectFlow.self) private var flow
    @Environment(\.dismissWindow) private var dismissWindow

    var body: some View {
        VStack(spacing: 0) {
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    ForEach(ConnectStep.allCases) { step in
                        StepRow(step: step)
                        if step != ConnectStep.allCases.last { Divider() }
                    }
                }
                .padding(.horizontal, 18)
            }
            Divider()
            HStack {
                Spacer()
                if flow.isFinished {
                    Button("Connect Another…") { Task { await flow.find() } }
                    Button("Close") { dismissWindow(id: WindowID.connect) }.keyboardShortcut(.defaultAction)
                } else if flow.isRunning {
                    Button("Cancel") { flow.cancel() }.keyboardShortcut(.cancelAction)
                } else if flow.destination != nil {
                    Button("Start Over") { Task { await flow.find() } }
                }
            }
            .padding(14)
        }
        .frame(width: 476, height: 520)
        .task { await flow.open() }
        .sheet(isPresented: Binding { flow.passwordPrompt != nil } set: { if !$0 { flow.answerPassword(nil) } }) {
            if let prompt = flow.passwordPrompt { PasswordSheet(prompt: prompt).id(ObjectIdentifier(prompt)) }
        }
    }
}

private struct StepRow: View {
    @Environment(ConnectFlow.self) private var flow
    let step: ConnectStep

    private var progress: ConnectFlow.Progress { flow.progress(of: step) }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text(step.title).font(.headline).foregroundStyle(isWaiting ? Color.muted : .primary)
                Spacer()
                status
            }
            .accessibilityElement(children: .combine)
            content
        }
        .padding(.vertical, 12)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    // 취소했거나 실행하지 않은 단계. 앞 단계가 모두 끝났으면 여기서 이어 간다
    private var isNext: Bool {
        isWaiting && step != .find && flow.destination != nil && !flow.isRunning && ConnectStep.allCases.prefix { $0 != step }.allSatisfy { $0 == .find || flow.progress(of: $0).isDone }
    }

    private var isWaiting: Bool {
        if case .waiting = progress { true } else { false }
    }

    @ViewBuilder private var status: some View {
        switch progress {
        case .waiting:
            EmptyView()
        case .running:
            HStack(spacing: 5) {
                ProgressView().controlSize(.mini)
                Text("In progress").font(.callout).foregroundStyle(Color.muted)
            }
        case .skipped:
            StatusLabel(text: String(localized: "Skipped"), symbol: "circle", color: .muted)
        case let .settled(report):
            switch report.state {
            case "done" where step == .find && flow.destination == nil: StatusLabel(text: String(localized: "Choose one"), symbol: "exclamationmark.triangle", color: .caution)
            case "done": StatusLabel(text: String(localized: "Done"), symbol: "checkmark.circle", color: .good)
            case "confirm": StatusLabel(text: String(localized: "Check needed"), symbol: "exclamationmark.triangle", color: .caution)
            default: StatusLabel(text: String(localized: "Failed"), symbol: "xmark.circle", color: .bad)
            }
        }
    }

    @ViewBuilder private var content: some View {
        if step == .find, flow.destination != nil {
            Text(flow.destination?.visibleLine ?? "").textSelection(.enabled)
        } else {
            switch progress {
            case .waiting:
                if isNext { Button("Continue") { Task { await flow.setUp(from: step) } } }
            case .running:
                Text(step.runningText(flow.hostLabel)).font(.callout).foregroundStyle(Color.muted)
            case .skipped:
                EmptyView()
            case let .settled(report):
                ReportView(step: step, report: report)
                if step == .find { AddressPicker() }
            }
        }
    }
}

// 단계가 끝났거나 멈춘 까닭과 다음에 할 일
private struct ReportView: View {
    @Environment(ConnectFlow.self) private var flow
    let step: ConnectStep
    let report: SetupReport

    private var isDone: Bool { report.state == "done" }

    var body: some View {
        @Bindable var flow = flow
        VStack(alignment: .leading, spacing: 8) {
            Text(report.text(for: flow.hostLabel)).textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
            if !isDone {
                if report.code == "HOST_KEY_UNKNOWN", let fingerprint = report.details?.fingerprints?.first {
                    Text(fingerprint.fingerprint.visibleLine).font(.callout.monospaced()).textSelection(.enabled)
                }
                if report.needsRemoteLogin { RemoteLoginSteps() }
                ForEach(report.commands, id: \.self) { next in
                    if let command = next.command {
                        Text(next.where == .here ? "Run on this Mac:" : "Run on \(flow.hostLabel):").font(.callout).foregroundStyle(Color.muted)
                        CommandBox(command: command)
                    }
                }
                if !report.isExplained(for: flow.hostLabel) {
                    ForEach(report.instructions, id: \.self) { Text($0.text?.visible ?? "").font(.callout) }
                }
                if let output = report.details?.output ?? report.details?.sshError, !output.isEmpty {
                    Text(output.visible).font(.caption.monospaced()).foregroundStyle(Color.muted).textSelection(.enabled).lineLimit(12)
                }
                if report.asksNames {
                    Grid(alignment: .leading) {
                        GridRow {
                            Text("Other computer")
                            TextField("Other computer", text: $flow.remoteName).labelsHidden()
                        }
                        GridRow {
                            Text("This Mac")
                            TextField("This Mac", text: $flow.ownName).labelsHidden()
                        }
                    }
                    .textFieldStyle(.roundedBorder)
                    .frame(maxWidth: 300)
                }
                if let changes = report.confirmation?.changes, !changes.isEmpty {
                    Text("pbridge will make these changes:").font(.callout).foregroundStyle(Color.muted)
                    ForEach(changes, id: \.self) { change in
                        Text(verbatim: "· \(change.where == .here ? String(localized: "This Mac") : flow.hostLabel): \(change.text.visible)")
                            .font(.callout).textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
                    }
                }
                buttons
            }
        }
    }

    private var buttons: some View {
        HStack {
            Spacer()
            if step == .ai { Button("Continue Without It") { flow.skipAI() } }
            if report.state == "confirm" {
                Button(report.approveTitle) { Task { await flow.approve(step, report) } }.buttonStyle(.borderedProminent)
            } else if step == .find {
                Button("Try Again") { Task { await flow.find() } }
            } else {
                Button("Try Again") { Task { await flow.setUp(from: step) } }.buttonStyle(.borderedProminent)
            }
        }
        .disabled(flow.isRunning)
    }
}

private struct RemoteLoginSteps: View {
    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            Text("1. On that Mac, open System Settings")
            Text("2. Go to General, then Sharing")
            Text("3. Turn on Remote Login")
            Text("4. Check that the account you log in with is allowed")
            Text("On Windows, start the OpenSSH Server service.").foregroundStyle(Color.muted)
        }
        .font(.callout)
    }
}

// 찾은 컴퓨터를 고르거나 주소를 적는다
private struct AddressPicker: View {
    @Environment(ConnectFlow.self) private var flow
    @State private var address = ""
    @State private var user = NSUserName()

    private var isReady: Bool { !address.trimmingCharacters(in: .whitespaces).isEmpty }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if !flow.found.isEmpty {
                Picker("Found computers", selection: $address) {
                    ForEach(flow.found, id: \.self) { computer in
                        Text(verbatim: "\(computer.name.visibleLine)  \(computer.destination.visibleLine)").tag(computer.destination)
                    }
                }
                .pickerStyle(.radioGroup)
                .labelsHidden()
            }
            Grid(alignment: .leading) {
                GridRow {
                    Text("Address")
                    TextField("Address", text: $address, prompt: Text(verbatim: "attic.local")).labelsHidden()
                }
                GridRow {
                    Text("Account there")
                    TextField("Account there", text: $user).labelsHidden()
                }
            }
            .textFieldStyle(.roundedBorder)
            .frame(maxWidth: 340)
            HStack {
                Spacer()
                Button("Continue") { Task { await flow.choose(address, user: user) } }
                    .buttonStyle(.borderedProminent)
                    .keyboardShortcut(.defaultAction)
                    .disabled(!isReady)
            }
        }
    }
}

private struct PasswordSheet: View {
    @Environment(ConnectFlow.self) private var flow
    @State private var password = ""
    let prompt: PasswordPrompt

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("Password for \(flow.destination?.visibleLine ?? "")").font(.headline)
            if prompt.isRetry { Text("That password was not accepted.").foregroundStyle(Color.bad) }
            Text("ssh asks for it to add this Mac's key. It is passed to ssh only and not saved.").font(.callout).fixedSize(horizontal: false, vertical: true)
            // 상대 컴퓨터가 정할 수 있는 글이라 앱의 글과 나눠 적는다
            Text("ssh says: \(prompt.text.visibleLine)").font(.caption.monospaced()).foregroundStyle(Color.muted).lineLimit(4)
            SecureField("Password", text: $password).textFieldStyle(.roundedBorder).onSubmit(logIn)
            HStack {
                Spacer()
                Button("Cancel") { flow.answerPassword(nil) }.keyboardShortcut(.cancelAction)
                Button("Log In", action: logIn).keyboardShortcut(.defaultAction).disabled(password.isEmpty)
            }
        }
        .padding(18)
        .frame(width: 380)
    }

    private func logIn() {
        guard !password.isEmpty else { return }
        flow.answerPassword(password)
    }
}
