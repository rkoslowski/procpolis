# Makes a recording fit for sharing (ADR 0009, ADR 0041).
add_library(procpolis_redact
    src/facts.cpp
    src/leak_check.cpp
    src/public_paths.cpp
    src/redactor.cpp)
add_library(procpolis::redact ALIAS procpolis_redact)

target_include_directories(procpolis_redact PUBLIC include PRIVATE src)
target_link_libraries(procpolis_redact PUBLIC procpolis::options procpolis::proto)
