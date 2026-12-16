
```mermaid
flowchart TB
    subgraph Client["SillyRealms"]
        Stage[单一 Stage]
        SDK[SDK API / Hooks]
        Host[Host]

        Stage --> SDK
        SDK --> Host
    end

    subgraph Server["Agent Server"]
        App[Application]
        World[World 核心业务]
        Session[Session 运行时元数据]
        Plugins[插件能力]

        subgraph Agent["Agent Runtime"]
            Definition[Agent Definition]
            Context[Context + EJS]
            Tools[Tools]
            Model[Model Config]
            Execution[Pi Agent]
            Storage[Thread / Run / Run Data]
            Events[Events / Usage]
        end

        App --> World
        App --> Session
        App --> Plugins
        App --> Agent

        World --> Context
        World --> Tools
        Plugins --> Context
        Plugins --> Tools
    end

    Host -->|HTTP| App
    Events -->|SSE| Host
```